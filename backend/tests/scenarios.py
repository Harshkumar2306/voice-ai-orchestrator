"""Synthetic acceptance examples for the offline path. These are not accuracy data."""
import asyncio
from unittest.mock import patch

import agent

Q, R, N = "QUALIFIED", "NEEDS_REVIEW", "NOT_INTERESTED"
RUBRIC = "Ask if they are looking to buy a house in the next 6 months and what their budget is."
# For offline triage, accept explicit intent and concrete details. Review ambiguity.
CASES = [
    ("buyer", Q, "User: I want to buy a house in 2 months. My budget is $500k."),
    ("decline", N, "User: No thanks, I am not interested."),
    ("stop", N, "User: Please stop calling."),
    ("polite", R, "AI: Is my audio clear?\nUser: Yes great thank you for calling today."),
    ("unrelated", R, "User: My brother works for a mortgage company downtown."),
    ("schedule", R, "User: My schedule is full for the next two weeks."),
    ("ai_only", R, "AI: I want to buy a house in 2 months for $400k."),
    ("summary_only", R, "", "Customer wants to buy a house in 2 months for $500k."),
    ("unlabeled", R, "Are you looking to buy a house within 2 months?"),
    ("voicemail", R, "User: Please leave a message after the tone."),
    ("uncertain", R, "User: Maybe a house or land. I'm just looking for now."),
    ("brief", R, "User: Yes."),
    ("opt_out", N, "User: I want to buy a house in 2 months, but please don’t call me again."),
    ("summary_conflict", R, "User: I want to buy a house in 2 months.", "The prospect is not interested."),
    ("negated", R, "User: I do not want to buy a house."),
    ("callback", R, "User: Call me back next week about my mortgage and budget."),
    ("misheard", R, "User: Did you say house or apartment? I missed that."),
    ("no_evidence", R, "User: I need to hang up for a meeting, call later."),
    ("outside_window", R, "User: I want to buy a house in 24 months for $350k."),
    ("empty", R, ""),
]


async def evaluate(case):
    name, expected, transcript, *summary = case
    with patch.object(agent, "_get_llm", return_value=(None, "offline")):
        result = await agent.app_graph.ainvoke({
            "company_instructions": RUBRIC, "transcript": transcript,
            "summary": summary[0] if summary else "", "dry_run": True,
        })
    return name, expected, result


async def main():
    for case in CASES:
        name, expected, state = await evaluate(case)
        print(name, expected, state["status_outcome"].value, state["confidence_score"],
              state["sentiment"], state["sentiment_score"], state["extracted_insights"]["recommended_next_action"][:12])


if __name__ == "__main__":
    asyncio.run(main())
