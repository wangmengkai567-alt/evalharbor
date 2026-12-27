"""Convert A2E chat prompts to and from Google Gen AI generate_content requests."""

from __future__ import annotations

import json
from types import MappingProxyType
from typing import TYPE_CHECKING, Any, Literal, Mapping, Optional, TypedDict

from a2e.client.__generated__ import v1
from a2e.client.utils.template_formatters import TemplateFormatter, to_formatter

if TYPE_CHECKING:
    from google.genai import types


class GoogleModelKwargs(TypedDict):
    model: str
    config: types.GenerateContentConfig


_MODES = {"zero_or_more": "AUTO", "one_or_more": "ANY", "none": "NONE", "specific_function": "ANY"}


def _tools_to_google(tools: v1.PromptTools) -> dict[str, Any]:
    from google.genai import types

    declarations = []
    for tool in tools["tools"]:
        fn = tool["function"]
        declaration = types.FunctionDeclaration(name=fn["name"], description=fn.get("description"))
        if (params := fn.get("parameters")) is not None:
            # Gen AI's typed Schema uses uppercase types. JSON Schema uses lowercase.
            if params.get("type") == "OBJECT":
                declaration.parameters = types.Schema.model_validate(params)
            else:
                declaration.parameters_json_schema = dict(params)
        declarations.append(declaration)
    result: dict[str, Any] = {"tools": [types.Tool(function_declarations=declarations)]}
    if choice := tools.get("tool_choice"):
        names = [choice["function_name"]] if choice["type"] == "specific_function" else None
        result["tool_config"] = types.ToolConfig(
            function_calling_config=types.FunctionCallingConfig(
                mode=types.FunctionCallingConfigMode(_MODES[choice["type"]]),
                allowed_function_names=names,
            )
        )
    return result


def _tools_from_google(config: types.GenerateContentConfig) -> v1.PromptTools:
    from google.genai import types

    functions: list[v1.PromptToolFunction] = []
    for tool in config.tools or []:
        if not isinstance(tool, types.Tool) or not tool.function_declarations:
            raise ValueError("A2E prompts require function declarations")
        for declaration in tool.function_declarations:
            if not declaration.name:
                raise ValueError("A function name is required")
            fn = v1.PromptToolFunctionDefinition(name=declaration.name)
            if declaration.description is not None:
                fn["description"] = declaration.description
            if declaration.parameters_json_schema is not None:
                fn["parameters"] = declaration.parameters_json_schema
            elif declaration.parameters is not None:
                fn["parameters"] = declaration.parameters.model_dump(
                    mode="json", by_alias=True, exclude_none=True
                )
            functions.append({"type": "function", "function": fn})
    result = v1.PromptTools(type="tools", tools=functions)
    if config.tool_config and (calling := config.tool_config.function_calling_config):
        names = calling.allowed_function_names
        if names:
            if calling.mode != "ANY" or len(names) != 1:
                raise ValueError("Only one specific function in ANY mode is supported")
            result["tool_choice"] = {"type": "specific_function", "function_name": names[0]}
        elif calling.mode == "ANY":
            result["tool_choice"] = {"type": "one_or_more"}
        elif calling.mode == "NONE":
            result["tool_choice"] = {"type": "none"}
        elif calling.mode in ("AUTO", None):
            result["tool_choice"] = {"type": "zero_or_more"}
        else:
            raise ValueError(f"Unsupported function calling mode: {calling.mode}")
    return result


def _parts_to_google(
    message: v1.PromptMessage,
    variables: Mapping[str, str],
    formatter: TemplateFormatter,
    calls: dict[str, str],
) -> list[types.Part]:
    from google.genai import types

    content = message["content"]
    if isinstance(content, str):
        return [types.Part(text=formatter.format(content, variables=variables))]
    parts = []
    for part in content:
        if part["type"] == "text":
            parts.append(types.Part(text=formatter.format(part["text"], variables=variables)))
        elif part["type"] == "tool_call":
            fn = part["tool_call"]
            call_id = part["tool_call_id"]
            calls[call_id] = fn["name"]
            call = types.FunctionCall(id=call_id, name=fn["name"], args=json.loads(fn["arguments"]))
            parts.append(types.Part(function_call=call))
        else:
            call_id = part["tool_call_id"]
            value = part["tool_result"]
            response = types.FunctionResponse(
                id=call_id,
                name=calls[call_id],
                response=dict(value) if isinstance(value, Mapping) else {"output": value},
            )
            parts.append(types.Part(function_response=response))
    return parts


def to_chat_messages_and_kwargs(
    obj: v1.PromptVersionData,
    /,
    *,
    variables: Mapping[str, str] = MappingProxyType({}),
    formatter: Optional[TemplateFormatter] = None,
) -> tuple[list[types.Content], GoogleModelKwargs]:
    from google.genai import types

    formatter = formatter or to_formatter(obj)
    if formatter is None or obj["template"]["type"] != "chat":
        raise ValueError("A chat template and formatter are required")
    params = obj["invocation_parameters"]
    config: dict[str, Any] = dict(params["google"]) if params["type"] == "google" else {}
    if tools := obj.get("tools"):
        config.update(_tools_to_google(tools))
    messages = []
    instructions = []
    calls: dict[str, str] = {}
    for message in obj["template"]["messages"]:
        parts = _parts_to_google(message, variables, formatter, calls)
        if message["role"] in ("system", "developer"):
            instructions.extend(parts)
            continue
        role = "model" if message["role"] in ("assistant", "model", "ai") else "user"
        messages.append(types.Content(role=role, parts=parts))
    if instructions:
        config["system_instruction"] = types.Content(parts=instructions)
    return messages, {"model": obj["model_name"], "config": types.GenerateContentConfig(**config)}


def _from_content(content: types.Content) -> v1.PromptMessage:
    parts: list[v1.TextContentPart | v1.ToolCallContentPart | v1.ToolResultContentPart] = []
    role: Literal["user", "assistant", "tool"] = "assistant" if content.role == "model" else "user"
    for part in content.parts or []:
        if part.text is not None:
            parts.append({"type": "text", "text": part.text})
        elif (call := part.function_call) and call.name:
            parts.append(
                {
                    "type": "tool_call",
                    "tool_call_id": call.id or call.name,
                    "tool_call": {
                        "type": "function",
                        "name": call.name,
                        "arguments": json.dumps(call.args or {}),
                    },
                }
            )
        elif (response := part.function_response) and response.name:
            role = "tool"
            parts.append(
                {
                    "type": "tool_result",
                    "tool_call_id": response.id or response.name,
                    "tool_result": response.response,
                }
            )
        else:
            raise ValueError("Unsupported Google content part")
    return {"role": role, "content": parts}


def create_prompt_version_from_google(
    obj: Mapping[str, Any],
    /,
    *,
    description: Optional[str] = None,
    template_format: Literal["F_STRING", "MUSTACHE", "NONE"] = "MUSTACHE",
    model_provider: Literal["GOOGLE"] = "GOOGLE",
) -> v1.PromptVersionData:
    from google.genai import types

    config = types.GenerateContentConfig.model_validate(obj.get("config") or {})
    messages: list[v1.PromptMessage] = []
    system = config.system_instruction
    if isinstance(system, str):
        messages.append({"role": "system", "content": system})
    elif isinstance(system, types.Content):
        instruction = _from_content(system)
        instruction["role"] = "system"
        messages.append(instruction)
    elif system is not None:
        raise ValueError("Expected a text or Content system instruction")
    contents = obj["contents"]
    for item in contents if isinstance(contents, list) else [contents]:
        if isinstance(item, str):
            messages.append({"role": "user", "content": item})
        else:
            messages.append(_from_content(types.Content.model_validate(item)))
    params = config.model_dump(
        include=set(v1.PromptGoogleInvocationParametersContent.__annotations__), exclude_none=True
    )
    result = v1.PromptVersionData(
        model_provider=model_provider,
        model_name=obj["model"],
        template={"type": "chat", "messages": messages},
        template_type="CHAT",
        template_format=template_format,
        invocation_parameters={"type": "google", "google": params},
    )
    if description is not None:
        result["description"] = description
    if config.tools or config.tool_config:
        result["tools"] = _tools_from_google(config)
    return result
