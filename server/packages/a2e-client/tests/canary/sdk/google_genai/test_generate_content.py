import json
from secrets import token_hex
from typing import Any, Mapping

import pytest
from faker import Faker
from google.genai import types

from a2e.client.types.prompts import PromptVersion


class TestContentConversion:
    def test_round_trip(self) -> None:
        content = types.Content(
            role="user", parts=[types.Part(text=token_hex(8)), types.Part(text=token_hex(8))]
        )
        request = {"model": "gemini", "contents": [content]}
        prompt = PromptVersion.from_google_genai(request)
        assert prompt.format()["contents"] == [content]


class TestTextPartConversion:
    def test_round_trip(self) -> None:
        part = types.Part(text=token_hex(8))
        prompt = PromptVersion.from_google_genai(
            {"model": "gemini", "contents": types.Content(role="user", parts=[part])}
        )
        assert prompt.format()["contents"][0].parts == [part]

    def test_formatter(self) -> None:
        prompt = PromptVersion.from_google_genai({"model": "gemini", "contents": token_hex(8)})
        variables = Faker().pydict(3, value_types=(int, float, bool, str))
        formatted = prompt.format(variables=variables, formatter=_MockFormatter())
        assert formatted["contents"][0].parts[0].text == json.dumps(variables)


def _f(a: int, b: list[float], c: str, d: list[bool], e: dict[str, Any]) -> int:
    raise NotImplementedError


def _g(a: list[int], b: float, c: list[str], d: bool, e: list[dict[str, Any]]) -> str:
    raise NotImplementedError


_FUNCTION_DECLARATIONS = [
    types.FunctionDeclaration.from_callable_with_api_option(callable=fn, api_option="GEMINI_API")
    for fn in (_f, _g)
]


class TestFunctionDeclarationConversion:
    @pytest.mark.parametrize("declaration", _FUNCTION_DECLARATIONS)
    def test_round_trip(self, declaration: types.FunctionDeclaration) -> None:
        config = types.GenerateContentConfig(
            tools=[types.Tool(function_declarations=[declaration])]
        )
        prompt = PromptVersion.from_google_genai(
            {"model": "gemini", "contents": "hello", "config": config}
        )
        restored = prompt.format()["config"].tools[0].function_declarations[0]
        assert restored == declaration


class TestToolKwargsConversion:
    @pytest.mark.parametrize("mode", ["ANY", "NONE", "AUTO"])
    def test_round_trip(self, mode: str) -> None:
        config = types.GenerateContentConfig(
            tools=[types.Tool(function_declarations=_FUNCTION_DECLARATIONS)],
            tool_config=types.ToolConfig(
                function_calling_config=types.FunctionCallingConfig(
                    mode=types.FunctionCallingConfigMode(mode)
                )
            ),
        )
        prompt = PromptVersion.from_google_genai(
            {"model": "gemini", "contents": "hello", "config": config}
        )
        formatted = prompt.format()
        assert formatted["config"].tools == config.tools
        assert formatted["config"].tool_config == config.tool_config


class _MockFormatter:
    def format(self, _: str, /, *, variables: Mapping[str, str]) -> str:
        return json.dumps(variables)
