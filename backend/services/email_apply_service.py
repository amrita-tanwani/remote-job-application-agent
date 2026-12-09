"""
Apply by email: jobs whose posting says "send your application to x@y".

Relay finds the address itself: in the job description (plain, mailto
links, Cloudflare-protected addresses) and on the posting page, which
the browser extension scans when there's no form. The user reviews the
email and presses Send; it goes out from their own mailbox (see
mail_service). Instructions in the posting are shown to the user, never
followed automatically; lines aimed at AI tools are flagged.
"""

import html
import re
from datetime import datetime, timezone
from pathlib import Path

from sqlalchemy import select, update

from database.connection import SessionLocal
from database.models import AgentRun, Application, Approval, Job
from services import mail_service
from services.audit_repository import safe_log_audit_event


EMAIL_RE = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")
APPLY_CONTEXT = re.compile(
    r"\b(apply|applying|application|applications|resume|cv|send|submit|candidates?)\b", re.I
)
IGNORED_EMAIL = re.compile(
    r"(^|[._-])(no-?reply|donotreply|privacy|unsubscribe|abuse|legal)([._-]|@)|@(example|test)\.|"
    r"\.(png|jpe?g|gif|svg|webp)$",
    re.I,
)
AI_WORDS = re.compile(
    r"\b(llms?|large language models?|language models?|chat ?gpt|gpt|a\.?i\.?|artificial intelligence|"
    r"bots?|automated|claude|gemini|copilot)\b",
    re.I,
)
DO_WORDS = re.compile(r"\b(include|add|mention|write|say|put|use|type|start|begin|insert|reply)\b", re.I)
INSTRUCTION_WORDS = re.compile(
    r"\b(include|mention|add|start|begin|write|subject|title|attach|put|word|phrase|reference)\b", re.I
)
INSTRUCTION_TOPIC = re.compile(r"\b(email|e-mail|subject|title|application|message|cover|word|letter|resume|cv)\b", re.I)
BLOCK_TAGS = re.compile(r"<\s*(br|/p|/li|/div|/h[1-6]|/tr|/blockquote|p|li|h[1-6])\b[^>]*>", re.I)

MAX_FOUND = 5


class EmailApplyError(Exception):
    """A problem the user can act on (shown as is)."""


def _now():
    return datetime.now(timezone.utc).replace(tzinfo=None)


def _clean(text, limit):
    return " ".join(str(text or "").split())[:limit]


def decode_cloudflare(hex_value: str) -> str:
    try:
        data = bytes.fromhex(hex_value)
        key = data[0]
        return bytes(b ^ key for b in data[1:]).decode("utf-8", "ignore")
    except (ValueError, IndexError):
        return ""


def _to_text(description: str) -> str:
    """HTML (or text) -> text with one block per line; protected emails decoded."""

    text = str(description or "")
    text = re.sub(
        r"<(a|span)\b[^>]*?(?:data-cfemail=\"([0-9a-fA-F]+)\"|href=\"[^\"]*/cdn-cgi/l/email-protection#([0-9a-fA-F]+)\")[^>]*>.*?</\1>",
        lambda m: " " + decode_cloudflare(m.group(2) or m.group(3)) + " ",
        text,
        flags=re.S | re.I,
    )
    text = re.sub(r"<a\b[^>]*href=\"mailto:([^\"?]+)[^\"]*\"[^>]*>.*?</a>", lambda m: " " + html.unescape(m.group(1)) + " ", text, flags=re.S | re.I)
    text = BLOCK_TAGS.sub("\n", text)
    text = re.sub(r"<[^>]+>", " ", text)
    text = html.unescape(text)
    lines = [" ".join(line.split()) for line in text.splitlines()]
    return "\n".join(line for line in lines if line)


def _sentences(text: str) -> list[str]:
    parts = []
    for line in text.splitlines():
        parts.extend(s.strip() for s in re.split(r"(?<=[.!?])\s+(?=[A-Z\"'(\[])", line) if s.strip())
    return parts


def _is_ai_trap(sentence: str) -> bool:
    return bool(AI_WORDS.search(sentence) and DO_WORDS.search(sentence))


def analyze_posting(description: str) -> dict:
    """Addresses, requested subject, instructions and AI-aimed lines."""

    text = _to_text(description)
    sentences = _sentences(text)
    traps = [_clean(s, 300) for s in sentences if _is_ai_trap(s)]
    trap_set = set(traps)
    usable = [s for s in sentences if _clean(s, 300) not in trap_set]

    found = []
    lines = text.splitlines()
    for index, line in enumerate(lines):
        for match in EMAIL_RE.finditer(line):
            email = match.group(0).strip(".").lower()
            context = " ".join(lines[max(0, index - 1): index + 1])
            if IGNORED_EMAIL.search(email) or not APPLY_CONTEXT.search(context):
                continue
            if any(f["email"] == email for f in found):
                continue
            if any(email in trap for trap in traps):
                continue
            found.append({"email": email, "source": "description", "context": _clean(line, 300)})

    usable_text = "\n".join(usable)
    subject = None
    for pattern in (
        r"(?:subject|title)(?: line)?[^\[\n]{0,40}\[([^\]\n]{3,150})\]",
        r"(?:subject|title)(?: line)?\s*(?:of|:|should be|must be|as)?\s*[\"“']([^\"”'\n]{3,150})[\"”']",
    ):
        match = re.search(pattern, usable_text, re.I)
        if match and not AI_WORDS.search(match.group(1)):
            subject = _clean(match.group(1), 150)
            break

    instructions = []
    for sentence in usable:
        if INSTRUCTION_WORDS.search(sentence) and INSTRUCTION_TOPIC.search(sentence) and len(sentence) < 400:
            cleaned = _clean(sentence, 300)
            if cleaned not in instructions:
                instructions.append(cleaned)

    return {
        "emails": found[:MAX_FOUND],
        "subject": subject,
        "instructions": instructions[:6],
        "ai_traps": traps[:4],
    }


def _load(db, user_id: int, application_id: int):
    application = db.scalar(
        select(Application).where(Application.id == application_id, Application.user_id == user_id)
    )
    if application is None:
        raise LookupError("Application not found.")
    return application, db.get(Job, application.job_id)


def _signature(cover_note: str, candidate: dict) -> str:
    note = cover_note.strip()
    name = candidate.get("full_name") or ""
    lines = []
    if name and name.lower() not in note[-200:].lower():
        lines += ["", "Best regards,", name]
    contact = [
        candidate.get(key)
        for key in ("email", "phone", "linkedin", "github", "portfolio")
        if candidate.get(key)
    ]
    contact = [c for c in contact if str(c).lower() not in note.lower()]
    if contact:
        lines += [""] if not lines else []
        lines += [str(c) for c in contact]
    return "\n".join(lines)


def get_email_apply(user: dict, application_id: int) -> dict:
    from services.extension_service import _classify_links, _has_file, _resume_for

    with SessionLocal() as db:
        application, job = _load(db, user["id"], application_id)
        resume = _resume_for(db, application)
        profile = dict((resume.parsed_json if resume else None) or {})
        payload = dict(application.payload_json or {})
        stored = dict(application.apply_email_json or {})
        has_file = _has_file(resume)
        file_name = Path(resume.file_path).name if has_file else None
        job_view = {"title": job.title, "company": job.company, "apply_url": job.apply_url, "source": job.source}
        description = job.description or ""
        status = application.status

    posting = analyze_posting(description)
    candidates = list(posting["emails"])
    for item in stored.get("found") or []:
        if not any(c["email"] == item.get("email") for c in candidates):
            candidates.append(
                {
                    "email": item.get("email"),
                    "source": "page",
                    "context": item.get("context") or "",
                    "page_host": item.get("page_host"),
                }
            )

    links = _classify_links(profile.get("links") or [])
    candidate = {
        "full_name": profile.get("name"),
        "email": profile.get("email") or user["email"],
        "phone": profile.get("phone"),
        **links,
    }
    cover_note = str(payload.get("cover_note") or "").strip()
    body = (cover_note + "\n" + _signature(cover_note, candidate)).strip() if cover_note else ""

    subject = posting["subject"] or stored.get("subject")
    default_subject = f"Application: {job_view['title']}"
    if candidate["full_name"]:
        default_subject += f" - {candidate['full_name']}"

    return {
        "application_id": application_id,
        "status": status,
        "job": job_view,
        "candidates": candidates[:MAX_FOUND],
        "subject": subject or default_subject,
        "subject_from_posting": bool(subject),
        "body": body,
        "instructions": posting["instructions"],
        "ai_traps": posting["ai_traps"],
        "attachment": {"available": has_file, "file_name": file_name},
        "mail": mail_service.get_mail_settings(user["id"]),
        "sent": stored.get("sent"),
    }


def record_page_emails(user: dict, public_id: str, emails: list[dict], subject: str | None, page_host: str | None):
    """Addresses the extension found on the posting page (no form there)."""

    from services.extension_service import _session_application

    clean = []
    for item in emails[:MAX_FOUND]:
        email = str(item.get("email") or "").strip().lower()
        if not mail_service.valid_email(email) or IGNORED_EMAIL.search(email):
            continue
        context = _clean(item.get("context"), 300)
        if _is_ai_trap(context) and not APPLY_CONTEXT.search(context):
            continue
        clean.append({"email": email, "context": context, "page_host": _clean(page_host, 255) or None})

    with SessionLocal() as db:
        _, application = _session_application(db, user["id"], public_id)
        stored = dict(application.apply_email_json or {})
        found = [f for f in stored.get("found") or [] if f.get("email") not in {c["email"] for c in clean}]
        stored["found"] = (clean + found)[:MAX_FOUND]
        page_subject = _clean(subject, 150)
        if page_subject and not AI_WORDS.search(page_subject):
            stored["subject"] = page_subject
        application.apply_email_json = stored
        db.commit()
        return {"saved": len(clean)}


def send_application_email(
    user: dict, application_id: int, *, to: str, subject: str, body: str, attach_resume: bool
) -> dict:
    """Send the application from the user's mailbox and mark it submitted."""

    from services.extension_service import _has_file, _resume_for, end_sessions_for_application

    to = to.strip().lower()
    subject = mail_service.clean_header(subject, 250)
    if not mail_service.valid_email(to):
        raise EmailApplyError("Enter a valid recipient address.")
    if not subject:
        raise EmailApplyError("Enter a subject.")
    if not body.strip():
        raise EmailApplyError("The email is empty.")
    if mail_service.get_mail_settings(user["id"]) is None:
        raise EmailApplyError("Set up email sending in Settings first.")

    with SessionLocal() as db:
        application, _ = _load(db, user["id"], application_id)
        if application.status != "prepared":
            raise EmailApplyError("Only approved applications that haven't been submitted can be sent.")

        attachment = None
        if attach_resume:
            resume = _resume_for(db, application)
            if not _has_file(resume):
                raise EmailApplyError("Your resume file isn't available. Upload it again or send without it.")
            path = Path(resume.file_path)
            profile = resume.parsed_json or {}
            base = re.sub(r"[^A-Za-z0-9]+", "_", str(profile.get("name") or "Resume")).strip("_")
            mime = {".pdf": "application/pdf", ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document"}.get(
                path.suffix.lower(), "application/octet-stream"
            )
            attachment = (f"{base or 'Resume'}_Resume{path.suffix.lower()}", path.read_bytes(), mime)

        # Claim it first so a double click can't send two emails.
        claimed = db.execute(
            update(Application)
            .where(Application.id == application_id, Application.status == "prepared")
            .values(status="submitted", submitted_at=_now())
        ).rowcount
        db.commit()
        if claimed != 1:
            raise EmailApplyError("This application was already submitted.")

        approval_id = (application.payload_json or {}).get("approval_id")

    try:
        sent = mail_service.send_mail(user["id"], to=to, subject=subject, body=body, attachment=attachment)
    except Exception:
        with SessionLocal() as db:
            db.execute(
                update(Application)
                .where(Application.id == application_id, Application.status == "submitted")
                .values(status="prepared", submitted_at=None)
            )
            db.commit()
        raise

    record = {
        "to": to,
        "subject": subject,
        "at": _now().isoformat(),
        "message_id": sent["message_id"],
        "from": sent["from"],
        "resume_attached": bool(attachment),
    }
    run_id = None
    with SessionLocal() as db:
        application = db.get(Application, application_id)
        stored = dict(application.apply_email_json or {})
        stored["sent"] = record
        application.apply_email_json = stored
        db.commit()
        if approval_id:
            approval = db.get(Approval, approval_id)
            if approval and approval.thread_id:
                run = db.scalars(select(AgentRun).where(AgentRun.thread_id == approval.thread_id)).first()
                run_id = run.id if run else None

    end_sessions_for_application(user["id"], application_id)
    if run_id is not None:
        safe_log_audit_event(
            user_id=user["id"],
            run_id=run_id,
            event_type="application_submitted",
            actor="user",
            detail={"application_id": application_id, "via": "email", "to": to},
        )
    return {"id": application_id, "status": "submitted", "sent": record}
