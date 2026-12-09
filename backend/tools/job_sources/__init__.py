from core.config import settings
from tools.job_sources.arbeitnow import ArbeitnowAdapter
from tools.job_sources.greenhouse import GreenhouseAdapter
from tools.job_sources.himalayas import HimalayasAdapter
from tools.job_sources.jobicy import JobicyAdapter
from tools.job_sources.lever import LeverAdapter
from tools.job_sources.remoteok import RemoteOKAdapter
from tools.job_sources.remotive import RemotiveAdapter


def _split(value: str | None) -> list[str]:
    return [item.strip() for item in (value or "").split(",") if item.strip()]


def get_job_sources():
    """All enabled JobSource adapters (aggregators + configured company boards)."""

    sources = [
        HimalayasAdapter(),
        RemotiveAdapter(),
        RemoteOKAdapter(),
        ArbeitnowAdapter(),
        JobicyAdapter(),
    ]

    sources += [GreenhouseAdapter(token) for token in _split(settings.GREENHOUSE_BOARDS)]
    sources += [LeverAdapter(site) for site in _split(settings.LEVER_SITES)]

    disabled = settings.disabled_job_sources
    return [source for source in sources if source.name.lower() not in disabled]
