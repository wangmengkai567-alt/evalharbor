from uuid import uuid4

import sqlalchemy as sa
from sqlalchemy.engine import Connection

WORKSPACE_SOURCES = (
    "datasets",
    "experiments",
    "experiments_dataset_examples",
    "experiment_runs",
    "experiment_run_annotations",
)
_ROW_EVENTS = ("INSERT", "UPDATE", "DELETE")


def define_workspace_revision(metadata: sa.MetaData) -> sa.Table:
    table = sa.Table(
        "workspace_revision",
        metadata,
        sa.Column("id", sa.Integer, primary_key=True),
        sa.Column("epoch", sa.String(32), nullable=False),
        sa.Column("version", sa.BigInteger, nullable=False),
    )
    sa.event.listen(table, "after_create", _install)
    sa.event.listen(table, "before_drop", _uninstall)
    return table


def _install(table: sa.Table, connection: Connection, **_: object) -> None:
    connection.execute(table.insert().values(id=1, epoch=uuid4().hex, version=0))
    if connection.dialect.name == "postgresql":
        # Defer writes to the shared revision until commit. The transaction ID
        # ensures a bulk write only changes the revision row once.
        connection.execute(
            sa.DDL("""
            CREATE FUNCTION update_workspace_revision() RETURNS trigger
            LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
            BEGIN
                UPDATE workspace_revision SET version = txid_current()
                WHERE id = 1 AND version <> txid_current();
                RETURN NULL;
            END;
            $$
        """)
        )
        for source in WORKSPACE_SOURCES:
            connection.execute(
                sa.DDL(f"""
                CREATE CONSTRAINT TRIGGER update_workspace_revision
                AFTER INSERT OR UPDATE OR DELETE ON {source}
                DEFERRABLE INITIALLY DEFERRED
                FOR EACH ROW EXECUTE FUNCTION update_workspace_revision()
            """)
            )
            connection.execute(
                sa.DDL(f"""
                CREATE TRIGGER truncate_workspace_revision AFTER TRUNCATE ON {source}
                FOR EACH STATEMENT EXECUTE FUNCTION update_workspace_revision()
            """)
            )
    else:
        for source in WORKSPACE_SOURCES:
            for operation in _ROW_EVENTS:
                connection.execute(
                    sa.DDL(f"""
                    CREATE TRIGGER workspace_revision_{source}_{operation.lower()}
                    AFTER {operation} ON {source} FOR EACH ROW BEGIN
                        UPDATE workspace_revision SET version = version + 1 WHERE id = 1;
                    END
                """)
                )


def _uninstall(_table: sa.Table, connection: Connection, **_: object) -> None:
    if connection.dialect.name == "postgresql":
        for source in WORKSPACE_SOURCES:
            connection.execute(sa.DDL(f"DROP TRIGGER update_workspace_revision ON {source}"))
            connection.execute(sa.DDL(f"DROP TRIGGER truncate_workspace_revision ON {source}"))
        connection.execute(sa.DDL("DROP FUNCTION update_workspace_revision()"))
    else:
        for source in WORKSPACE_SOURCES:
            for operation in _ROW_EVENTS:
                connection.execute(
                    sa.DDL(f"DROP TRIGGER workspace_revision_{source}_{operation.lower()}")
                )
