"""Prompt conversion for Groq and Mistral chat-completion message payloads."""

from collections.abc import Iterable, Iterator, Mapping
from typing import Any, Literal, TypedDict, cast

from typing_extensions import NotRequired

from a2e.client.__generated__ import v1
from a2e.client.helpers.sdk.openai.chat import (
    _TextContentPartConversion,
    _ToolCallContentPartConversion,
    _ToolKwargsConversion,
)
from a2e.client.utils.template_formatters import TemplateFormatter

_from_text = _TextContentPartConversion.from_openai
_to_text = _TextContentPartConversion.to_openai
_from_tool_call = _ToolCallContentPartConversion.from_openai
_to_tool_call = _ToolCallContentPartConversion.to_openai


class ImageContentPart(TypedDict):
    type: Literal["image"]
    image: str | Mapping[str, str]


class ChatMessage(TypedDict):
    """SDK message with prompt content parts and the original message fields."""

    role: Literal["user", "assistant", "system", "tool", "developer"]
    content: NotRequired[str | list[v1.TextContentPart | ImageContentPart] | None]
    tool_calls: NotRequired[list[v1.ToolCallContentPart]]
    tool_call_id: NotRequired[str]
    name: NotRequired[str]


def _from_image(part: Mapping[str, Any]) -> ImageContentPart:
    return ImageContentPart(type="image", image=part["image_url"])


def _to_image(
    part: ImageContentPart, variables: Mapping[str, str], formatter: TemplateFormatter
) -> dict[str, Any]:
    image = part["image"]
    if isinstance(image, str):
        url: str | dict[str, str] = formatter.format(image, variables=variables)
    else:
        url = {**image, "url": formatter.format(image["url"], variables=variables)}
    return {"type": "image_url", "image_url": url}


def _from_content_part(part: Mapping[str, Any]) -> v1.TextContentPart | ImageContentPart:
    if part["type"] == "text":
        return _from_text(part)
    if part["type"] == "image_url":
        return _from_image(part)
    raise ValueError(f"Unsupported chat content part: {part['type']}")


def _from_message(message: Mapping[str, Any]) -> ChatMessage:
    converted = cast(ChatMessage, dict(message))
    content = message.get("content")
    if content is not None and not isinstance(content, str):
        converted["content"] = [_from_content_part(part) for part in content]
    if "tool_calls" in message and message["tool_calls"] is not None:
        converted["tool_calls"] = [_from_tool_call(call) for call in message["tool_calls"]]
    return converted


def _to_messages(
    message: ChatMessage, variables: Mapping[str, str], formatter: TemplateFormatter
) -> Iterator[dict[str, Any]]:
    converted = dict(message)
    content = message.get("content")
    if isinstance(content, str):
        converted["content"] = formatter.format(content, variables=variables)
    elif content is not None:
        converted["content"] = [
            _to_text(part, variables, formatter)
            if part["type"] == "text"
            else _to_image(part, variables, formatter)
            for part in content
        ]
    if (calls := message.get("tool_calls")) is not None:
        converted["tool_calls"] = [_to_tool_call(call, variables, formatter) for call in calls]
    yield converted


def _from_tools(tools: Iterable[dict[str, Any]]) -> v1.PromptTools | None:
    return _ToolKwargsConversion.from_openai({"tools": list(tools)})


def _to_tools(tools: v1.PromptTools | None) -> list[dict[str, Any]]:
    return list(_ToolKwargsConversion.to_openai(tools).get("tools", ()))
