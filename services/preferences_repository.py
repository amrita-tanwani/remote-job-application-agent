
from sqlalchemy import select

from database.connection import SessionLocal
from database.models import Preference


def preferences_to_dict(preference: Preference) -> dict:
    return {
        "titles": preference.titles_json or [],
        "seniority": preference.seniority,
        "tz_min": preference.tz_min,
        "tz_max": preference.tz_max,
        "salary_floor": preference.salary_floor,
        "excluded_companies": preference.excluded_companies_json or [],
        "daily_cap": preference.daily_cap,
    }


def get_user_preferences(user_id: int):
    with SessionLocal() as db:
        statement = select(Preference).where(
            Preference.user_id == user_id
        )

        return db.scalars(statement).first()


def save_user_preferences(user_id: int, preferences: dict):
    with SessionLocal() as db:
        preference = db.get(Preference, user_id)

        if preference is None:
            preference = Preference(user_id=user_id)
            db.add(preference)

        preference.titles_json = preferences["titles"]
        preference.seniority = preferences.get("seniority")
        preference.tz_min = preferences.get("tz_min")
        preference.tz_max = preferences.get("tz_max")
        preference.salary_floor = preferences.get("salary_floor")
        preference.excluded_companies_json = preferences.get(
            "excluded_companies", []
        )
        preference.daily_cap = preferences["daily_cap"]

        db.commit()
        db.refresh(preference)

        return preference
