"""Tier-2 LLM escalation interface.

Provides a clean adapter interface with:
  - Deterministic offline mock provider (default; CI-safe, zero cost)
  - Optional live Amazon Bedrock / Anthropic mode via env vars

Set LLM_PROVIDER=bedrock or LLM_PROVIDER=anthropic and supply credentials
to use live inference. Otherwise the offline mock is used.
"""

from __future__ import annotations

import hashlib
import json
import logging
import os
from abc import ABC, abstractmethod
from dataclasses import dataclass

from backend.categories import CATEGORIES

logger = logging.getLogger(__name__)

ESCALATION_PROMPT_TEMPLATE = """\
You are a document classification assistant. Classify the following document
into exactly one of these categories:

{categories}

Respond with valid JSON only, in this exact structure:
{{
  "predicted_class": "<category>",
  "top2_alternatives": ["<category>", "<category>"],
  "rationale": "<one or two concise sentences explaining the classification>"
}}

Document:
---
{text}
---
"""


@dataclass
class Tier2Result:
    predicted_class: str
    top2_alternatives: list[str]
    rationale: str
    provider: str
    prompt_hash: str


class LLMAdapter(ABC):
    @abstractmethod
    def classify(self, text: str) -> Tier2Result:
        """Classify text. Never raises; returns a safe result on error."""
        ...


class OfflineMockLLMAdapter(LLMAdapter):
    """Deterministic offline mock. Returns a fixed plausible classification."""

    def classify(self, text: str) -> Tier2Result:
        # Deterministic: use text hash to pick a stable category
        h = int(hashlib.md5(text.encode()).hexdigest(), 16)
        idx = h % len(CATEGORIES)
        alt1 = CATEGORIES[(idx + 1) % len(CATEGORIES)]
        alt2 = CATEGORIES[(idx + 2) % len(CATEGORIES)]
        predicted = CATEGORIES[idx]

        prompt_hash = hashlib.sha256(text.encode()).hexdigest()[:16]

        return Tier2Result(
            predicted_class=predicted,
            top2_alternatives=[alt1, alt2],
            rationale=(
                "Offline mock provider: classification based on document hash. "
                "In production this would use an LLM to analyse document structure and language."
            ),
            provider="offline_mock",
            prompt_hash=prompt_hash,
        )


class BedrockLLMAdapter(LLMAdapter):
    """Amazon Bedrock adapter. Requires AWS credentials and MODEL_ID env var."""

    def __init__(self) -> None:
        self.model_id = os.environ.get(
            "BEDROCK_MODEL_ID", "anthropic.claude-3-sonnet-20240229-v1:0"
        )
        self.region = os.environ.get("AWS_REGION", "eu-west-2")

    def classify(self, text: str) -> Tier2Result:
        try:
            import boto3  # type: ignore[import-untyped]

            prompt = ESCALATION_PROMPT_TEMPLATE.format(
                categories="\n".join(f"- {c}" for c in CATEGORIES),
                text=text[:4000],
            )
            prompt_hash = hashlib.sha256(prompt.encode()).hexdigest()[:16]
            client = boto3.client("bedrock-runtime", region_name=self.region)
            body = json.dumps(
                {
                    "anthropic_version": "bedrock-2023-05-31",
                    "max_tokens": 256,
                    "messages": [{"role": "user", "content": prompt}],
                }
            )
            response = client.invoke_model(modelId=self.model_id, body=body)
            content = json.loads(response["body"].read())
            text_out = content["content"][0]["text"]
            parsed = json.loads(text_out)
            return Tier2Result(
                predicted_class=parsed["predicted_class"],
                top2_alternatives=parsed.get("top2_alternatives", []),
                rationale=parsed.get("rationale", ""),
                provider="bedrock",
                prompt_hash=prompt_hash,
            )
        except Exception as exc:
            logger.warning("Bedrock classification failed, falling back: %s", exc)
            return OfflineMockLLMAdapter().classify(text)


class AnthropicLLMAdapter(LLMAdapter):
    """Direct Anthropic API adapter. Requires ANTHROPIC_API_KEY env var."""

    def classify(self, text: str) -> Tier2Result:
        try:
            import anthropic  # type: ignore[import-untyped]

            api_key = os.environ.get("ANTHROPIC_API_KEY") or os.environ.get("LLM_API_KEY")
            if not api_key:
                raise ValueError("ANTHROPIC_API_KEY not set")

            prompt = ESCALATION_PROMPT_TEMPLATE.format(
                categories="\n".join(f"- {c}" for c in CATEGORIES),
                text=text[:4000],
            )
            prompt_hash = hashlib.sha256(prompt.encode()).hexdigest()[:16]
            client = anthropic.Anthropic(api_key=api_key)
            message = client.messages.create(
                model="claude-3-5-sonnet-20241022",
                max_tokens=256,
                messages=[{"role": "user", "content": prompt}],
            )
            text_out = message.content[0].text  # type: ignore[union-attr]
            parsed = json.loads(text_out)
            return Tier2Result(
                predicted_class=parsed["predicted_class"],
                top2_alternatives=parsed.get("top2_alternatives", []),
                rationale=parsed.get("rationale", ""),
                provider="anthropic",
                prompt_hash=prompt_hash,
            )
        except Exception as exc:
            logger.warning("Anthropic classification failed, falling back: %s", exc)
            return OfflineMockLLMAdapter().classify(text)


def get_llm_adapter() -> LLMAdapter:
    provider = os.environ.get("LLM_PROVIDER", "offline").lower()
    if provider == "bedrock":
        return BedrockLLMAdapter()
    if provider == "anthropic":
        return AnthropicLLMAdapter()
    return OfflineMockLLMAdapter()
