"""Parse a resume with the resume agent and print the profile.

    uv run python -m scripts.check_resume_parse sample_resume.pdf
"""

import json
import sys

from agents.resume_agent import resume_agent


if __name__ == "__main__":
    path = sys.argv[1] if len(sys.argv) > 1 else "sample_resume.pdf"
    result = resume_agent({"resume_path": path})
    print(json.dumps(result["resume_data"], indent=2))
