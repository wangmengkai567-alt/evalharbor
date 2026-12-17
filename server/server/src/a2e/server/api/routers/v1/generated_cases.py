"""Shared validation for generated, imported and reviewed test cases."""

import json
import unicodedata
from typing import Annotated, Any, Literal

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    JsonValue,
    TypeAdapter,
    ValidationError,
    field_validator,
)

MAX_CASES = 20
STATE = TypeAdapter(dict[str, JsonValue], config=ConfigDict(strict=True))
Category = Literal["normal", "edge", "tool_failure"]
Name = Annotated[str, Field(min_length=1, max_length=120)]


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, str_strip_whitespace=True)


class ToolDefinition(StrictModel):
    name: Name
    description: str = Field(min_length=1, max_length=1000)


class AgentProject(StrictModel):
    name: Name
    description: str = Field(min_length=1, max_length=10000)
    tools: list[ToolDefinition] = Field(max_length=30)
    rules: list[Annotated[str, Field(min_length=1, max_length=1000)]] = Field(
        min_length=1, max_length=30
    )

    @field_validator("tools")
    @classmethod
    def unique_tool_names(cls, tools: list[ToolDefinition]) -> list[ToolDefinition]:
        if len({tool.name for tool in tools}) != len(tools):
            raise ValueError("工具名称不能重复")
        return tools


class GeneratedCase(StrictModel):
    title: Name
    category: Category
    instruction: str = Field(min_length=1, max_length=2000)
    initial_state: dict[str, JsonValue]
    expected_answer: str = Field(min_length=1, max_length=2000)
    expected_state: dict[str, JsonValue]
    answer_mode: Literal["exact", "rubric"]
    grading_criteria: str = Field(min_length=1, max_length=1800)
    required_tools: list[Name] = Field(max_length=30)
    forbidden_tools: list[Name] = Field(max_length=30)
    rule_ids: list[Annotated[int, Field(ge=1)]] = Field(min_length=1, max_length=30)

    @field_validator(
        "initial_state", "expected_state", mode="plain", json_schema_input_type=dict[str, JsonValue]
    )
    @classmethod
    def validate_state(cls, value: Any) -> dict[str, JsonValue]:
        # State keys and values are data. Only trim whitespace on form fields.
        state = STATE.validate_python(value)
        if len(json.dumps(state, ensure_ascii=False, allow_nan=False)) > 6000:
            raise ValueError("状态不能超过 6000 个字符")
        pending = list(state.values())
        while pending:
            item = pending.pop()
            if isinstance(item, dict):
                pending.extend(item.values())
            elif isinstance(item, list):
                pending.extend(item)
            elif isinstance(item, (int, float)) and abs(item) > 2**53 - 1:
                raise ValueError("状态含超出网页安全范围的数字，请用字符串保存。")
        return state


class ReviewCase(GeneratedCase):
    task_id: Name


class DatasetHeader(StrictModel):
    project: AgentProject
    generator_model: Name | None = None


class DatasetFile(DatasetHeader):
    cases: list[ReviewCase] = Field(min_length=1, max_length=MAX_CASES)


class ImportRequest(StrictModel):
    model_config = ConfigDict(str_strip_whitespace=False)
    format: Literal["json", "jsonl"]
    content: str = Field(max_length=2_000_000)


class ImportPreview(StrictModel):
    errors: list[str]
    draft: DatasetFile | None = None


def case_errors(
    project: AgentProject, cases: list[ReviewCase], lines: list[str] | None = None
) -> list[str]:
    known_tools = {tool.name for tool in project.tools}
    seen_instructions: set[tuple[str, str]] = set()
    seen_ids: set[str] = set()
    errors = []
    for index, case in enumerate(cases, 1):
        prefix = lines[index - 1] if lines else f"用例 {index}"
        if case.task_id in seen_ids:
            errors.append(f"{prefix}的用例 ID 重复（{case.task_id}）")
        seen_ids.add(case.task_id)
        instruction = " ".join(unicodedata.normalize("NFKC", case.instruction).casefold().split())
        state = json.dumps(case.initial_state, sort_keys=True, ensure_ascii=False)
        identity = (instruction, state)
        if identity in seen_instructions:
            errors.append(f"{prefix}的任务输入和初始状态重复")
        seen_instructions.add(identity)
        required = set(case.required_tools)
        forbidden = set(case.forbidden_tools)
        if required & forbidden:
            errors.append(f"{prefix}的必调工具与禁调工具重叠")
        if unknown := (required | forbidden) - known_tools:
            errors.append(f"{prefix}引用了未定义的工具 {', '.join(sorted(unknown))}")
        if len(required) != len(case.required_tools) or len(forbidden) != len(case.forbidden_tools):
            errors.append(f"{prefix}的工具规则存在重复项")
        if max(case.rule_ids) > len(project.rules) or len(set(case.rule_ids)) != len(case.rule_ids):
            errors.append(f"{prefix}的规则编号不存在或重复")
        if case.category == "tool_failure" and not required:
            errors.append(f"{prefix}需要标记接受故障结果的必调工具")
    return errors


def _json_rows(content: str, rows: list[Any]) -> list[str]:
    """Locate case starts in a validated JSON object, including pretty-printed exports."""
    decoder = json.JSONDecoder()
    pos = content.index("{") + 1
    while True:
        start = content.index('"', pos)
        key, pos = decoder.raw_decode(content, start)
        pos = content.index(":", pos) + 1
        if key == "cases":
            break
        while content[pos] in " \t\r\n":
            pos += 1
        _, pos = decoder.raw_decode(content, pos)
    pos = content.index("[", pos) + 1
    labels = []
    for index in range(len(rows)):
        while content[pos] in " \t\r\n,":
            pos += 1
        labels.append(f"第 {content.count(chr(10), 0, pos) + 1} 行（用例 {index + 1}）")
        _, pos = decoder.raw_decode(content, pos)
    return labels


def _validation_errors(label: str, exc: ValidationError) -> list[str]:
    messages = {
        "extra_forbidden": "不可识别的字段",
        "missing": "缺少必填字段",
        "string_too_short": "不能为空",
    }
    return [
        f"{label} · {'.'.join(map(str, err['loc']))} {messages.get(err['type'], err['msg'])}"
        for err in exc.errors(include_input=False)
    ]


def _unique_fields(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
    result = dict(pairs)
    if len(result) != len(pairs):
        raise ValueError("JSON 对象包含重复字段")
    return result


def preview_import(body: ImportRequest) -> ImportPreview:
    content = body.content.removeprefix("\ufeff")
    errors: list[str] = []
    entries: list[tuple[str, Any]] = []
    header: Any = None
    header_label = "第 1 行（项目）"
    if body.format == "json":
        try:
            header = json.loads(content, object_pairs_hook=_unique_fields)
        except json.JSONDecodeError as exc:
            return ImportPreview(errors=[f"第 {exc.lineno} 行，第 {exc.colno} 列 · 非法 JSON"])
        except (ValueError, RecursionError):
            return ImportPreview(errors=["非法 JSON，请检查重复字段、数值与嵌套深度。"])
        if not isinstance(header, dict) or not isinstance(header.get("cases"), list):
            return ImportPreview(errors=["JSON 需包含 project 对象与 cases 数组。"])
        rows = header.pop("cases")
        if len(rows) > MAX_CASES:
            return ImportPreview(errors=[f"最多导入 {MAX_CASES} 条用例。"])
        entries = list(zip(_json_rows(content, rows), rows))
    else:
        is_header = True
        for number, line in enumerate(content.split("\n"), 1):
            if not line.strip():
                continue
            label = f"第 {number} 行"
            if is_header:
                header_label = label
            try:
                value = json.loads(line, object_pairs_hook=_unique_fields)
            except (ValueError, RecursionError):
                errors.append(f"{label} · 非法 JSON，请检查语法、重复字段及嵌套深度。")
            else:
                if is_header:
                    header = value
                else:
                    entries.append((label, value))
            is_header = False
            if len(entries) + len(errors) > MAX_CASES:
                return ImportPreview(errors=[f"最多导入 {MAX_CASES} 条用例。"])

    try:
        info = DatasetHeader.model_validate(header)
    except ValidationError as exc:
        errors.extend(_validation_errors(header_label, exc))
        info = None
    cases = []
    labels = []
    for label, raw in entries:
        try:
            cases.append(ReviewCase.model_validate(raw))
            labels.append(label)
        except ValidationError as exc:
            errors.extend(_validation_errors(label, exc))
    if not entries and not errors:
        errors.append("至少需要一条用例。")
    if info:
        errors.extend(case_errors(info.project, cases, labels))
    if errors or not info:
        return ImportPreview(errors=errors)
    return ImportPreview(errors=[], draft=DatasetFile(**info.model_dump(), cases=cases))
