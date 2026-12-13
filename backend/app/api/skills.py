"""Skill catalog endpoint exposing all 16 recovery skills and live usage counts."""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db import get_db, set_rls_context
from app.models.agent_action import AgentAction
from app.services.skills import DEFAULT_PLAYBOOK, SKILL_REGISTRY

router = APIRouter(prefix="/skills", tags=["skills"])


@router.get("")
async def list_skills(
    merchant_id: uuid.UUID | None = None,
    session: AsyncSession = Depends(get_db),
):
    """Return all 16 skills with live execution counts for the merchant."""
    counts: dict[str, int] = {}
    if merchant_id:
        await set_rls_context(session, merchant_id)
        res = await session.execute(
            select(AgentAction.tool_name, func.count(AgentAction.id))
            .where(AgentAction.merchant_id == merchant_id)
            .group_by(AgentAction.tool_name)
        )
        counts = {row[0]: int(row[1]) for row in res.all()}

    skills_out = []
    for skill in SKILL_REGISTRY:
        skills_out.append({
            **skill,
            "executions": counts.get(skill["id"], 0),
        })

    return {
        "total_skills": len(skills_out),
        "skills": skills_out,
        "playbook": DEFAULT_PLAYBOOK,
    }
