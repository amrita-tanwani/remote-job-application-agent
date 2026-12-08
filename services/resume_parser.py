
from pathlib import Path

from pypdf import PdfReader
from docx import Document


def extract_resume_text(file_path: str) -> str:
    """
    Extract text from PDF or DOCX resume files.
    """

    path = Path(file_path)

    if not path.exists():
        raise FileNotFoundError(
            f"Resume file not found: {file_path}"
        )

    extension = path.suffix.lower()

    if extension == ".pdf":
        reader = PdfReader(str(path))

        if reader.is_encrypted:
            raise ValueError("Encrypted PDF files are not supported.")

        text_parts = []

        for page in reader.pages:
            page_text = page.extract_text() or ""
            text_parts.append(page_text)

        extracted_text = "\n".join(text_parts)

    elif extension == ".docx":
        document = Document(str(path))

        text_parts = []

        # Extract paragraph text.
        for paragraph in document.paragraphs:
            if paragraph.text.strip():
                text_parts.append(paragraph.text)

        # Extract text from tables.
        for table in document.tables:
            for row in table.rows:
                row_text = " | ".join(
                    cell.text.strip() for cell in row.cells
                )

                if row_text.strip():
                    text_parts.append(row_text)

        extracted_text = "\n".join(text_parts)

    else:
        raise ValueError(
            "Only PDF and DOCX files are supported."
        )

    extracted_text = extracted_text.strip()

    if not extracted_text:
        raise ValueError(
            "No readable text found in the resume."
        )

    return extracted_text
