"""
build_graph(): the outer LangGraph, compiled with a durable SQLite
checkpointer (separate file from the app database, so migrations never
touch it). Pending approvals survive restarts (HITL-3).
"""

import sqlite3

from langgraph.checkpoint.sqlite import SqliteSaver
from langgraph.graph import END, START, StateGraph

from agents.supervisor import (
    apply_node,
    discovery_node,
    matching_node,
    preparation_node,
    resume_node,
    route_after_apply,
    route_from_supervisor,
    supervisor_node,
)
from core.config import settings
from schemas.state import AgentState


def create_checkpointer(path: str | None = None) -> SqliteSaver:
    connection = sqlite3.connect(
        path or settings.CHECKPOINT_DB_PATH,
        check_same_thread=False,
    )
    connection.execute("PRAGMA journal_mode=WAL")

    checkpointer = SqliteSaver(connection)
    checkpointer.setup()

    return checkpointer


def build_graph(checkpointer=None):
    builder = StateGraph(AgentState)

    builder.add_node("supervisor", supervisor_node)
    builder.add_node("resume_agent", resume_node)
    builder.add_node("discovery_agent", discovery_node)
    builder.add_node("matching_agent", matching_node)
    builder.add_node("preparation_agent", preparation_node)
    builder.add_node("apply_agent", apply_node)

    builder.add_edge(START, "supervisor")
    builder.add_conditional_edges(
        "supervisor",
        route_from_supervisor,
        ["resume_agent", "preparation_agent"],
    )

    builder.add_edge("resume_agent", "discovery_agent")
    builder.add_edge("discovery_agent", "matching_agent")
    builder.add_edge("matching_agent", END)

    builder.add_edge("preparation_agent", "apply_agent")
    builder.add_conditional_edges(
        "apply_agent",
        route_after_apply,
        {"apply_agent": "apply_agent", "__end__": END},
    )

    return builder.compile(
        checkpointer=checkpointer if checkpointer is not None else create_checkpointer()
    )


job_application_graph = build_graph()
