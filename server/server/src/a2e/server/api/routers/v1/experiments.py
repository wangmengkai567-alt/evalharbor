import json
from collections.abc import Sequence
from datetime import datetime
from hashlib import sha256
from random import getrandbits
from typing import Any, Optional
from urllib.parse import quote

import pandas as pd
import sqlalchemy as sa
from fastapi import APIRouter, Depends, HTTPException, Path, Query, Response
from pydantic import Field
from sqlalchemy import and_, func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import joinedload
from starlette.requests import Request
from starlette.responses import PlainTextResponse
from strawberry.relay import GlobalID

from a2e.db import models
from a2e.db.helpers import (
    SupportedSQLDialect,
    get_experiment_incomplete_runs_query,
    insert_experiment_with_examples_snapshot,
)
from a2e.db.insertion.helpers import insert_on_conflict
from a2e.server.api.routers.v1.datasets import DatasetExample
from a2e.server.api.types.node import from_global_id_with_expected_type
from a2e.server.authorization import is_not_locked
from a2e.server.bearer_auth import A2EUser
from a2e.server.benchmark_outcomes import (
    ExperimentStats,
    ResultSummary,
    experiment_stats,
    export_output,
    run_failed,
)
from a2e.server.dml_event import ExperimentInsertEvent
from a2e.server.experiments.utils import generate_experiment_project_name

from .datasets import _resolve_split_identifiers
from .models import V1RoutesBaseModel
from .utils import (
    PaginatedResponseBody,
    ResponseBody,
    add_errors_to_responses,
    add_text_csv_content_to_responses,
)

router = APIRouter(tags=["experiments"], include_in_schema=True)


def _short_uuid() -> str:
    return str(getrandbits(32).to_bytes(4, "big").hex())


def _generate_experiment_name(dataset_name: str) -> str:
    """
    Generate a semi-unique name for the experiment.
    """
    short_ds_name = dataset_name[:8].replace(" ", "-")
    return f"{short_ds_name}-{_short_uuid()}"


class Experiment(V1RoutesBaseModel):
    id: str = Field(description="The ID of the experiment")
    dataset_id: str = Field(description="The ID of the dataset associated with the experiment")
    dataset_version_id: str = Field(
        description="The ID of the dataset version associated with the experiment"
    )
    repetitions: int = Field(description="Number of times the experiment is repeated", gt=0)
    metadata: dict[str, Any] = Field(description="Metadata of the experiment")
    project_name: Optional[str] = Field(
        description="The name of the project associated with the experiment"
    )
    created_at: datetime = Field(description="The creation timestamp of the experiment")
    updated_at: datetime = Field(description="The last update timestamp of the experiment")
    example_count: int = Field(description="Number of examples in the experiment")
    result_summary: ResultSummary
    successful_run_count: int = Field(description="Recorded runs without execution failures")
    failed_run_count: int = Field(description="Number of failed runs in the experiment")
    missing_run_count: int = Field(
        description="Number of missing (not yet executed) runs in the experiment"
    )


def _experiment_response(exp: models.Experiment, stats: ExperimentStats) -> Experiment:
    summary = stats.result
    return Experiment(
        id=str(GlobalID("Experiment", str(exp.id))),
        dataset_id=str(GlobalID("Dataset", str(exp.dataset_id))),
        dataset_version_id=str(GlobalID("DatasetVersion", str(exp.dataset_version_id))),
        repetitions=exp.repetitions,
        metadata=exp.metadata_,
        project_name=exp.project_name,
        created_at=exp.created_at,
        updated_at=exp.updated_at,
        example_count=summary.example_count,
        successful_run_count=summary.succeeded + summary.unknown,
        failed_run_count=summary.failed,
        missing_run_count=summary.missing,
        result_summary=summary,
    )


class WorkspaceDataset(V1RoutesBaseModel):
    id: str
    name: str
    created_at: datetime
    metadata: dict[str, Any]


class WorkspaceSummary(V1RoutesBaseModel):
    datasets: list[WorkspaceDataset]
    experiments: list[Experiment]


@router.get("/workspace", include_in_schema=False)
async def workspace_summary(request: Request) -> Response:
    """Read the console catalog without per-dataset requests or full run exports."""
    dataset = models.Dataset
    experiment = models.Experiment
    async with request.app.state.db() as session:
        # Read the revision and catalog from the same database snapshot.
        if session.get_bind().dialect.name == "sqlite":
            await session.execute(sa.text("BEGIN"))
        else:
            await session.connection(execution_options={"isolation_level": "REPEATABLE READ"})

        revision = models.workspace_revision
        epoch, version = (await session.execute(select(revision.c.epoch, revision.c.version))).one()
        tag = f'W/"workspace-v1-{epoch}-{version}"'
        headers = {"ETag": tag, "Cache-Control": "private, no-cache"}
        if request.headers.get("if-none-match") == tag:
            return Response(status_code=304, headers=headers)

        datasets = [
            WorkspaceDataset(
                id=str(GlobalID("Dataset", str(row.id))),
                name=row.name,
                created_at=row.created_at,
                metadata={"source": row.source},
            )
            for row in await session.execute(
                select(
                    dataset.id,
                    dataset.name,
                    dataset.created_at,
                    dataset.metadata_["source"].as_string().label("source"),
                ).order_by(dataset.id.desc())
            )
        ]
        # Use the same order as the paginated lists, bounding the live run projections.
        experiments: list[Experiment] = []
        rows = await session.stream_scalars(
            select(experiment)
            .order_by(experiment.dataset_id.desc(), experiment.id.desc())
            .execution_options(yield_per=100)
        )
        async for batch in rows.partitions(100):
            stats = await experiment_stats(session, batch)
            experiments.extend(_experiment_response(exp, stats[exp.id]) for exp in batch)

    body = WorkspaceSummary(datasets=datasets, experiments=experiments).model_dump_json().encode()
    return Response(body, media_type="application/json", headers=headers)


class CreateExperimentRequestBody(V1RoutesBaseModel):
    """
    Details of the experiment to be created
    """

    name: Optional[str] = Field(
        default=None,
        description=("Name of the experiment (if omitted, a random name will be generated)"),
    )
    description: Optional[str] = Field(
        default=None, description="An optional description of the experiment"
    )
    metadata: Optional[dict[str, Any]] = Field(
        default=None, description="Metadata for the experiment"
    )
    version_id: Optional[str] = Field(
        default=None,
        description=(
            "ID of the dataset version over which the experiment will be run "
            "(if omitted, the latest version will be used)"
        ),
    )
    splits: Optional[list[str]] = Field(
        default=None,
        description="List of dataset split identifiers (GlobalIDs or names) to filter by",
    )
    repetitions: int = Field(
        default=1, description="Number of times the experiment should be repeated for each example"
    )


class CreateExperimentResponseBody(ResponseBody[Experiment]):
    pass


@router.post(
    "/datasets/{dataset_id}/experiments",
    dependencies=[Depends(is_not_locked)],
    operation_id="createExperiment",
    summary="Create experiment on a dataset",
    responses=add_errors_to_responses(
        [{"status_code": 404, "description": "Dataset or DatasetVersion not found"}]
    ),
    response_description="Experiment retrieved successfully",
)
async def create_experiment(
    request: Request,
    request_body: CreateExperimentRequestBody,
    dataset_id: str = Path(..., title="Dataset ID"),
) -> CreateExperimentResponseBody:
    try:
        dataset_globalid = GlobalID.from_id(dataset_id)
    except Exception as e:
        raise HTTPException(
            detail=f"Invalid dataset ID format: {dataset_id}",
            status_code=422,
        ) from e
    try:
        dataset_rowid = from_global_id_with_expected_type(dataset_globalid, "Dataset")
    except ValueError:
        raise HTTPException(
            detail="Dataset with ID {dataset_globalid} does not exist",
            status_code=404,
        )

    dataset_version_globalid_str = request_body.version_id
    if dataset_version_globalid_str is not None:
        try:
            dataset_version_globalid = GlobalID.from_id(dataset_version_globalid_str)
        except Exception as e:
            raise HTTPException(
                detail=f"Invalid dataset version ID format: {dataset_version_globalid_str}",
                status_code=422,
            ) from e
        try:
            dataset_version_id = from_global_id_with_expected_type(
                dataset_version_globalid, "DatasetVersion"
            )
        except ValueError:
            raise HTTPException(
                detail=f"DatasetVersion with ID {dataset_version_globalid_str} does not exist",
                status_code=404,
            )

    async with request.app.state.db() as session:
        result = (
            await session.execute(select(models.Dataset).where(models.Dataset.id == dataset_rowid))
        ).scalar()
        if result is None:
            raise HTTPException(
                detail=f"Dataset with ID {dataset_globalid} does not exist",
                status_code=404,
            )
        dataset_name = result.name
        if dataset_version_globalid_str is None:
            dataset_version_result = await session.execute(
                select(models.DatasetVersion)
                .where(models.DatasetVersion.dataset_id == dataset_rowid)
                .order_by(models.DatasetVersion.id.desc())
            )
            dataset_version = dataset_version_result.scalar()
            if not dataset_version:
                raise HTTPException(
                    detail=f"Dataset {dataset_globalid} does not have any versions",
                    status_code=404,
                )
            dataset_version_id = dataset_version.id
            dataset_version_globalid = GlobalID("DatasetVersion", str(dataset_version_id))
        else:
            dataset_version = await session.execute(
                select(models.DatasetVersion).where(
                    models.DatasetVersion.id == dataset_version_id,
                    models.DatasetVersion.dataset_id == dataset_rowid,
                )
            )
            dataset_version = dataset_version.scalar()
            if not dataset_version:
                raise HTTPException(
                    detail=f"Dataset {dataset_globalid} has no version {dataset_version_globalid}",
                    status_code=404,
                )
        user_id: Optional[int] = None
        if request.app.state.authentication_enabled and isinstance(request.user, A2EUser):
            user_id = int(request.user.identity)

        # generate a semi-unique name for the experiment
        experiment_name = request_body.name or _generate_experiment_name(dataset_name)
        project_name = generate_experiment_project_name()
        project_description = (
            f"dataset_id: {dataset_globalid}\ndataset_version_id: {dataset_version_globalid}"
        )
        experiment = models.Experiment(
            dataset_id=int(dataset_rowid),
            dataset_version_id=int(dataset_version_id),
            name=experiment_name,
            description=request_body.description,
            repetitions=request_body.repetitions,
            metadata_=request_body.metadata or {},
            project_name=project_name,
            user_id=user_id,
        )

        if request_body.splits is not None:
            # Resolve split identifiers (IDs or names) to IDs and names
            resolved_split_ids, _ = await _resolve_split_identifiers(session, request_body.splits)

            # Generate experiment dataset splits relation
            # prior to the crosswalk table insert
            # in insert_experiment_with_examples_snapshot
            experiment.experiment_dataset_splits = [
                models.ExperimentDatasetSplit(dataset_split_id=split_id)
                for split_id in resolved_split_ids
            ]

        # crosswalk table assumes the relation is already present
        await insert_experiment_with_examples_snapshot(session, experiment)

        dialect = SupportedSQLDialect(session.bind.dialect.name)
        project_rowid = await session.scalar(
            insert_on_conflict(
                dict(
                    name=project_name,
                    description=project_description,
                    created_at=experiment.created_at,
                    updated_at=experiment.updated_at,
                ),
                dialect=dialect,
                table=models.Project,
                unique_by=("name",),
            ).returning(models.Project.id)
        )
        assert project_rowid is not None

        stats = (await experiment_stats(session, [experiment]))[experiment.id]
        data = _experiment_response(experiment, stats)
    request.state.event_queue.put(ExperimentInsertEvent((experiment.id,)))
    return CreateExperimentResponseBody(data=data)


class GetExperimentResponseBody(ResponseBody[Experiment]):
    pass


@router.get(
    "/experiments/{experiment_id}",
    operation_id="getExperiment",
    summary="Get experiment by ID",
    responses=add_errors_to_responses(
        [{"status_code": 404, "description": "Experiment not found"}]
    ),
    response_description="Experiment retrieved successfully",
)
async def get_experiment(request: Request, experiment_id: str) -> GetExperimentResponseBody:
    try:
        experiment_globalid = GlobalID.from_id(experiment_id)
    except Exception as e:
        raise HTTPException(
            detail=f"Invalid experiment ID format: {experiment_id}",
            status_code=422,
        ) from e
    try:
        experiment_rowid = from_global_id_with_expected_type(experiment_globalid, "Experiment")
    except ValueError:
        raise HTTPException(
            detail="Experiment with ID {experiment_globalid} does not exist",
            status_code=404,
        )

    async with request.app.state.db() as session:
        experiment = await session.execute(
            select(models.Experiment).where(models.Experiment.id == experiment_rowid)
        )
        experiment = experiment.scalar()
        if not experiment:
            raise HTTPException(
                detail=f"Experiment with ID {experiment_globalid} does not exist",
                status_code=404,
            )

        stats = (await experiment_stats(session, [experiment]))[experiment.id]
        return GetExperimentResponseBody(data=_experiment_response(experiment, stats))


@router.delete(
    "/experiments/{experiment_id}",
    operation_id="deleteExperiment",
    summary="Delete experiment by ID",
    responses=add_errors_to_responses(
        [{"status_code": 404, "description": "Experiment not found"}]
    ),
    response_description="Experiment deleted successfully",
    status_code=204,
)
async def delete_experiment(
    request: Request,
    experiment_id: str,
    delete_project: bool = Query(
        default=False,
        description=(
            "If true, also delete the project associated with the experiment "
            "that contains traces and spans for the experiment tasks."
        ),
    ),
) -> None:
    try:
        experiment_globalid = GlobalID.from_id(experiment_id)
    except Exception as e:
        raise HTTPException(
            detail=f"Invalid experiment ID format: {experiment_id}",
            status_code=422,
        ) from e
    try:
        experiment_rowid = from_global_id_with_expected_type(experiment_globalid, "Experiment")
    except ValueError:
        raise HTTPException(
            detail=f"Experiment with ID {experiment_globalid} does not exist",
            status_code=404,
        )

    # Stop any running experiment and wait for in-flight shielded DB writes
    # to drain, avoiding FK constraint violations from concurrent writes.
    # Note: only drains experiments owned by this replica. In multi-replica
    # deployments, another replica's shielded writes may still race with
    # the DELETE (possible FK errors or orphaned rows), but these are
    # harmless since the experiment is being deleted anyway.
    await request.state.experiment_runner.stop_experiment(experiment_rowid)

    stmt = (
        sa.delete(models.Experiment)
        .where(models.Experiment.id == experiment_rowid)
        .returning(models.Experiment.project_name)
    )
    async with request.app.state.db() as session:
        result = (await session.execute(stmt)).first()
        if result is None:
            raise HTTPException(detail="Experiment does not exist", status_code=404)
        project_name = result.project_name
        if delete_project and project_name:
            delete_project_stmt = sa.delete(models.Project).where(
                models.Project.name == project_name
            )
            await session.execute(delete_project_stmt)


class ListExperimentsResponseBody(PaginatedResponseBody[Experiment]):
    pass


class IncompleteExperimentRun(V1RoutesBaseModel):
    """
    Information about incomplete runs for a dataset example
    """

    dataset_example: DatasetExample = Field(description="The dataset example")
    repetition_numbers: list[int] = Field(
        description="List of repetition numbers that need to be run"
    )


class GetIncompleteExperimentRunsResponseBody(PaginatedResponseBody[IncompleteExperimentRun]):
    pass


@router.get(
    "/experiments/{experiment_id}/incomplete-runs",
    operation_id="getIncompleteExperimentRuns",
    summary="Get incomplete runs for an experiment",
    responses=add_errors_to_responses(
        [
            {"status_code": 404, "description": "Experiment not found"},
            {"status_code": 422, "description": "Invalid cursor format"},
        ]
    ),
    response_description="Incomplete runs retrieved successfully",
)
async def get_incomplete_runs(
    request: Request,
    experiment_id: str,
    cursor: Optional[str] = Query(default=None, description="Cursor for pagination"),
    limit: int = Query(
        default=50, description="Maximum number of examples with incomplete runs to return", gt=0
    ),
) -> GetIncompleteExperimentRunsResponseBody:
    """
    Get runs that need to be completed for this experiment.

    Returns all incomplete runs, including both missing runs (not yet attempted)
    and failed runs (attempted but have errors).

    Args:
        experiment_id: The ID of the experiment
        cursor: Cursor for pagination
        limit: Maximum number of results to return

    Returns:
        Paginated list of incomplete runs grouped by dataset example,
        with repetition numbers that need to be run
    """
    try:
        experiment_globalid = GlobalID.from_id(experiment_id)
    except Exception as e:
        raise HTTPException(
            detail=f"Invalid experiment ID format: {experiment_id}",
            status_code=422,
        ) from e
    try:
        id_ = from_global_id_with_expected_type(experiment_globalid, "Experiment")
    except ValueError:
        raise HTTPException(
            detail=f"Experiment with ID {experiment_globalid} does not exist",
            status_code=404,
        )

    # Parse cursor if provided
    cursor_example_rowid: Optional[int] = None
    if cursor:
        try:
            cursor_gid = GlobalID.from_id(cursor)
            cursor_example_rowid = from_global_id_with_expected_type(cursor_gid, "DatasetExample")
        except (ValueError, AttributeError):
            raise HTTPException(
                detail=f"Invalid cursor format: {cursor}",
                status_code=422,
            )

    # Fetch experiment first (we need its repetitions count for the query)
    async with request.app.state.db() as session:
        experiment_result = await session.execute(select(models.Experiment).filter_by(id=id_))
        experiment = experiment_result.scalar()
        if not experiment:
            raise HTTPException(
                detail=f"Experiment with ID {experiment_globalid} does not exist",
                status_code=404,
            )

        dialect = request.app.state.db.dialect

        stmt = get_experiment_incomplete_runs_query(
            experiment,
            dialect,
            cursor_example_rowid=cursor_example_rowid,
            limit=limit,
        )

        result = await session.execute(stmt)
        all_examples = result.all()

        # Check if there's a next page
        has_next_page = len(all_examples) > limit
        if has_next_page:
            # Remove the extra row
            examples_to_process = all_examples[:limit]
            # The cursor points to the FIRST item of the NEXT page
            next_item_id = all_examples[limit][0].dataset_example_id
            next_cursor = str(GlobalID("DatasetExample", str(next_item_id)))
        else:
            examples_to_process = all_examples
            next_cursor = None

        # Parse incomplete repetitions and build response
        # Optimization: Precompute the "all repetitions" list for completely missing examples
        # to avoid recomputing it for every missing example
        all_repetitions = list(range(1, experiment.repetitions + 1))
        incomplete_runs_list: list[IncompleteExperimentRun] = []

        for revision, successful_count, incomplete_reps in examples_to_process:
            example_id = revision.dataset_example_id

            # Three regimes:
            # 1. Completely missing (successful_count = 0): all repetitions are incomplete
            # 2. Partially completed (0 < successful_count < R): parse from SQL result
            # 3. Totally completed (successful_count = R): filtered out by SQL HAVING clause

            if successful_count == 0:
                # Regime 1: Completely missing - use precomputed list
                incomplete = all_repetitions
            else:
                # Regime 2: Partially completed - parse incomplete reps from SQL
                if dialect is SupportedSQLDialect.POSTGRESQL:
                    # PostgreSQL returns array (list), filter out nulls
                    incomplete = [r for r in incomplete_reps if r is not None]
                else:
                    # SQLite returns JSON string
                    incomplete = [r for r in json.loads(incomplete_reps) if r is not None]

            # Build response
            example_globalid = GlobalID("DatasetExample", str(example_id))
            incomplete_runs_list.append(
                IncompleteExperimentRun(
                    dataset_example=DatasetExample(
                        id=str(example_globalid),
                        input=revision.input,
                        output=revision.output,
                        metadata=revision.metadata_,
                        updated_at=revision.created_at,
                    ),
                    repetition_numbers=sorted(incomplete),
                )
            )

        return GetIncompleteExperimentRunsResponseBody(
            data=incomplete_runs_list, next_cursor=next_cursor
        )


@router.get(
    "/datasets/{dataset_id}/experiments",
    operation_id="listExperiments",
    summary="List experiments by dataset",
    description="Retrieve a paginated list of experiments for the specified dataset.",
    response_description="Paginated list of experiments for the dataset",
    responses=add_errors_to_responses([422]),
)
async def list_experiments(
    request: Request,
    dataset_id: str = Path(..., title="Dataset ID"),
    cursor: Optional[str] = Query(
        default=None,
        description="Cursor for pagination (base64-encoded experiment ID)",
    ),
    limit: int = Query(
        default=50, description="The max number of experiments to return at a time.", gt=0
    ),
) -> ListExperimentsResponseBody:
    try:
        dataset_gid = GlobalID.from_id(dataset_id)
    except Exception as e:
        raise HTTPException(
            detail=f"Invalid dataset ID format: {dataset_id}",
            status_code=422,
        ) from e
    try:
        dataset_rowid = from_global_id_with_expected_type(dataset_gid, "Dataset")
    except ValueError:
        raise HTTPException(
            detail=f"Dataset with ID {dataset_gid} does not exist",
            status_code=404,
        )
    async with request.app.state.db() as session:
        query = (
            select(models.Experiment)
            .where(models.Experiment.dataset_id == dataset_rowid)
            .order_by(models.Experiment.id.desc())
        )

        # Handle cursor for pagination
        if cursor:
            try:
                cursor_gid = GlobalID.from_id(cursor)
                cursor_rowid = from_global_id_with_expected_type(cursor_gid, "Experiment")
                query = query.where(models.Experiment.id <= cursor_rowid)
            except (ValueError, Exception):
                raise HTTPException(
                    detail=f"Invalid cursor format: {cursor}",
                    status_code=422,
                )

        # Overfetch by 1 to determine if there's a next page
        query = query.limit(limit + 1)

        result = await session.execute(query)
        experiments = result.scalars().all()

        if not experiments:
            return ListExperimentsResponseBody(data=[], next_cursor=None)

        # Handle pagination: check if we have a next page
        next_cursor = None
        if len(experiments) == limit + 1:
            last_experiment = experiments[-1]
            next_cursor = str(GlobalID("Experiment", str(last_experiment.id)))
            experiments = experiments[:-1]  # Remove the extra overfetched experiment

        stats = await experiment_stats(session, experiments)
        data = [_experiment_response(exp, stats[exp.id]) for exp in experiments]

    return ListExperimentsResponseBody(data=data, next_cursor=next_cursor)


async def _get_experiment_runs_and_revisions(
    session: AsyncSession, experiment_rowid: int, *, allow_empty: bool = False
) -> tuple[
    models.Experiment, Sequence[tuple[models.ExperimentRun, models.DatasetExampleRevision, bool]]
]:
    experiment = await session.get(models.Experiment, experiment_rowid)
    if not experiment:
        raise HTTPException(detail="Experiment not found", status_code=404)
    revision_ids = (
        select(func.max(models.DatasetExampleRevision.id))
        .join(
            models.DatasetExample,
            models.DatasetExample.id == models.DatasetExampleRevision.dataset_example_id,
        )
        .where(
            and_(
                models.DatasetExampleRevision.dataset_version_id <= experiment.dataset_version_id,
                models.DatasetExample.dataset_id == experiment.dataset_id,
            )
        )
        .group_by(models.DatasetExampleRevision.dataset_example_id)
        .scalar_subquery()
    )
    snapshot = select(models.ExperimentDatasetExample.dataset_example_id).where(
        models.ExperimentDatasetExample.experiment_id == experiment_rowid
    )
    in_plan = and_(
        models.ExperimentRun.dataset_example_id.in_(snapshot),
        models.ExperimentRun.repetition_number.between(1, experiment.repetitions),
    )
    runs_and_revisions = (
        (
            await session.execute(
                select(models.ExperimentRun, models.DatasetExampleRevision, in_plan)
                .join(
                    models.DatasetExample,
                    models.DatasetExample.id == models.ExperimentRun.dataset_example_id,
                )
                .join(
                    models.DatasetExampleRevision,
                    and_(
                        models.DatasetExample.id
                        == models.DatasetExampleRevision.dataset_example_id,
                        models.DatasetExampleRevision.id.in_(revision_ids),
                        models.DatasetExampleRevision.revision_kind != "DELETE",
                    ),
                )
                .options(
                    joinedload(models.ExperimentRun.annotations),
                )
                .where(models.ExperimentRun.experiment_id == experiment_rowid)
                .order_by(
                    models.ExperimentRun.dataset_example_id,
                    models.ExperimentRun.repetition_number,
                )
            )
        )
        .unique()
        .tuples()
        .all()
    )
    if not runs_and_revisions and not allow_empty:
        raise HTTPException(
            detail="Experiment has no runs",
            status_code=404,
        )
    return experiment, runs_and_revisions


async def _comparison_samples(
    session: AsyncSession, experiment: models.Experiment
) -> list[dict[str, Any]]:
    """Include planned examples even when none of their runs have been recorded."""
    snapshot = models.ExperimentDatasetExample
    revision = models.DatasetExampleRevision
    stmt = (
        select(revision)
        .join(snapshot, snapshot.dataset_example_revision_id == revision.id)
        .where(snapshot.experiment_id == experiment.id)
        .order_by(snapshot.dataset_example_id)
    )
    generated = experiment.metadata_.get("dataset_source") == "generated"
    tools = None
    if generated:
        version = await session.get(models.DatasetVersion, experiment.dataset_version_id)
        dataset = await session.get(models.Dataset, experiment.dataset_id)
        if not version or not dataset or version.dataset_id != dataset.id:
            raise HTTPException(409, "实验与测试集版本不匹配。")
        project = version.metadata_.get("agent_project", dataset.metadata_.get("agent_project"))
        if isinstance(project, dict):
            tools = project.get("tools")

    samples = []
    async for row in await session.stream_scalars(stmt):
        task_id = row.metadata_.get("task_id")
        fingerprint = None
        # Include the grader's references, rule texts and environment in cross-version checks.
        if row.input and row.output and (
            not generated or (tools is not None and row.metadata_.get("source_rules"))
        ):
            content = json.dumps(
                [row.input, row.output, row.metadata_, tools], sort_keys=True, ensure_ascii=False
            )
            fingerprint = sha256(content.encode()).hexdigest()
        samples.append(
            {
                "example_id": str(GlobalID("DatasetExample", str(row.dataset_example_id))),
                "task_id": str(task_id) if isinstance(task_id, (str, int)) else None,
                "fingerprint": fingerprint,
            }
        )
    return samples


def _comparison_output(output: Any) -> dict[str, Any]:
    """Keep measurements needed for the UI. Do not forward task responses or tool calls."""
    if not isinstance(output, dict):
        return {}
    fields = {
        "status": output.get("status"),
        "error": bool(output.get("error")),
        "agent_model": output.get("agent_model"),
        "total_token_usage": output.get("total_token_usage"),
    }
    activity = output.get("model_activity")
    if isinstance(activity, dict):
        fields["model_activity"] = {"aggregate": activity.get("aggregate")}
    return fields


def _comparison_annotation(annotation: models.ExperimentRunAnnotation) -> dict[str, Any]:
    meta = annotation.metadata_
    return {
        "name": annotation.name,
        "score": annotation.score,
        "label": annotation.label,
        "error": "error" if annotation.error else None,
        "metadata": {
            "version": meta.get("version"),
            "grader_error": "error" if meta.get("grader_error") else None,
            "invalid_score": "invalid" if meta.get("invalid_score") is not None else None,
        },
    }


@router.get(
    "/experiments/{experiment_id}/json",
    operation_id="getExperimentJSON",
    summary="Download experiment runs as a JSON file",
    response_class=PlainTextResponse,
    responses=add_errors_to_responses(
        [
            {"status_code": 404, "description": "Experiment not found"},
        ]
    ),
)
async def get_experiment_json(
    request: Request,
    experiment_id: str = Path(..., title="Experiment ID"),
    comparison: bool = False,
) -> Response:
    try:
        experiment_globalid = GlobalID.from_id(experiment_id)
    except Exception as e:
        raise HTTPException(
            detail=f"Invalid experiment ID format: {experiment_id}",
            status_code=422,
        ) from e
    try:
        experiment_rowid = from_global_id_with_expected_type(experiment_globalid, "Experiment")
    except ValueError:
        raise HTTPException(
            detail=f"Invalid experiment ID: {experiment_globalid}",
            status_code=422,
        )

    async with request.app.state.db() as session:
        experiment, rows = await _get_experiment_runs_and_revisions(
            session, experiment_rowid, allow_empty=comparison
        )
        trace_rows = await session.execute(
            select(models.Trace.trace_id, models.Project.name, models.Trace.spans.any())
            .select_from(models.ExperimentRun)
            .join(models.ExperimentRun.trace)
            .join(models.Trace.project)
            .where(models.ExperimentRun.experiment_id == experiment_rowid)
        )
        traces = {trace_id: (project, has_spans) for trace_id, project, has_spans in trace_rows}
        records = []
        for run, revision, in_plan in rows:
            trace = traces.get(run.trace_id) if run.trace_id else None
            annotations: list[dict[str, Any]] = []
            for annotation in run.annotations:
                if (
                    run_failed(run)
                    and annotation.name == experiment.metadata_.get("primary_metric")
                ):
                    continue
                if comparison:
                    annotations.append(_comparison_annotation(annotation))
                    continue
                annotations.append(
                    {
                        "name": annotation.name,
                        "annotator_kind": annotation.annotator_kind,
                        "label": annotation.label,
                        "score": annotation.score,
                        "explanation": annotation.explanation,
                        "trace_id": annotation.trace_id,
                        "error": annotation.error,
                        "metadata": annotation.metadata_,
                        "start_time": annotation.start_time.isoformat(),
                        "end_time": annotation.end_time.isoformat(),
                    }
                )
            record: dict[str, Any] = {
                "experiment_id": experiment_id,
                "primary_metric": experiment.metadata_.get("primary_metric"),
                "grading_version": experiment.metadata_.get("grading_version"),
                "in_plan": in_plan,
                "example_id": str(
                    GlobalID(models.DatasetExample.__name__, str(run.dataset_example_id))
                ),
                "repetition_number": run.repetition_number,
                "latency_ms": run.latency_ms,
                "start_time": run.start_time.isoformat(),
                "end_time": run.end_time.isoformat(),
                "trace_id": run.trace_id,
                "trace_project_name": trace[0] if trace else None,
                "trace_has_spans": bool(trace and trace[1]),
                "prompt_token_count": run.prompt_token_count,
                "completion_token_count": run.completion_token_count,
                "annotations": annotations,
            }
            if comparison:
                record["output"] = _comparison_output(run.output["task_output"])
                record["error"] = "error" if run.error else None
            else:
                record.update(
                    input=revision.input,
                    reference_output=revision.output,
                    metadata=revision.metadata_,
                    output=export_output(run),
                    error=run.error,
                )
            records.append(record)

        if comparison:
            samples = await _comparison_samples(session, experiment)
            stats = await experiment_stats(session, [experiment])
            return Response(
                content=json.dumps(
                    {
                        "samples": samples,
                        "records": records,
                        "revision": stats[experiment.id].result.revision,
                    }
                ),
                media_type="application/json",
            )

        return Response(
            content=json.dumps(records, ensure_ascii=False, indent=2),
            headers={
                "content-disposition": (
                    f"attachment; filename*=UTF-8''{quote(experiment.name, safe='')}.json"
                ),
            },
            media_type="application/json",
        )


@router.get(
    "/experiments/{experiment_id}/csv",
    operation_id="getExperimentCSV",
    summary="Download experiment runs as a CSV file",
    responses={**add_text_csv_content_to_responses(200)},
)
async def get_experiment_csv(
    request: Request,
    experiment_id: str = Path(..., title="Experiment ID"),
) -> Response:
    try:
        experiment_globalid = GlobalID.from_id(experiment_id)
    except Exception as e:
        raise HTTPException(
            detail=f"Invalid experiment ID format: {experiment_id}",
            status_code=422,
        ) from e
    try:
        experiment_rowid = from_global_id_with_expected_type(experiment_globalid, "Experiment")
    except ValueError:
        raise HTTPException(
            detail=f"Invalid experiment ID: {experiment_globalid}",
            status_code=422,
        )

    async with request.app.state.db() as session:
        experiment, rows = await _get_experiment_runs_and_revisions(session, experiment_rowid)
        records = []
        for run, revision, in_plan in rows:
            output = export_output(run)
            serialized_run_output = json.dumps(output) if isinstance(output, dict) else output
            record = {
                "experiment_id": experiment_id,
                "primary_metric": experiment.metadata_.get("primary_metric"),
                "grading_version": experiment.metadata_.get("grading_version"),
                "in_plan": in_plan,
                "example_id": str(GlobalID("DatasetExample", str(run.dataset_example_id))),
                "repetition_number": run.repetition_number,
                "input": json.dumps(revision.input),
                "reference_output": json.dumps(revision.output),
                "output": serialized_run_output,
                "error": run.error,
                "latency_ms": run.latency_ms,
                "start_time": run.start_time.isoformat(),
                "end_time": run.end_time.isoformat(),
                "trace_id": run.trace_id,
                "prompt_token_count": run.prompt_token_count,
                "completion_token_count": run.completion_token_count,
            }
            for annotation in run.annotations:
                if (
                    run_failed(run)
                    and annotation.name == experiment.metadata_.get("primary_metric")
                ):
                    continue
                prefix = f"annotation_{annotation.name}"
                record.update(
                    {
                        f"{prefix}_label": annotation.label,
                        f"{prefix}_score": annotation.score,
                        f"{prefix}_explanation": annotation.explanation,
                        f"{prefix}_metadata": json.dumps(annotation.metadata_),
                        f"{prefix}_annotator_kind": annotation.annotator_kind,
                        f"{prefix}_trace_id": annotation.trace_id,
                        f"{prefix}_error": annotation.error,
                        f"{prefix}_start_time": annotation.start_time.isoformat(),
                        f"{prefix}_end_time": annotation.end_time.isoformat(),
                    }
                )
            records.append(record)

        df = pd.DataFrame.from_records(records)
        csv_content = df.to_csv(index=False).encode()

        return Response(
            content=csv_content,
            headers={
                "content-disposition": (
                    f"attachment; filename*=UTF-8''{quote(experiment.name, safe='')}.csv"
                ),
                "content-type": "text/csv",
            },
        )
