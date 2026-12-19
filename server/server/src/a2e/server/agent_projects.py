"""Describe an agent's capabilities and rules for dataset generation."""

from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, field_validator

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
