
from pathlib import Path

from pypdf import PdfReader
from pypdf.errors import PdfReadError
from docx import Document


# Resumes are short. Bound the work a crafted file can cause.
MAX_PDF_PAGES = 10
MAX_TEXT_CHARS = 100_000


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
        try:
            reader = PdfReader(str(path))

            if reader.is_encrypted:
                raise ValueError("Encrypted PDF files are not supported.")

            if len(reader.pages) > MAX_PDF_PAGES:
                raise ValueError(
                    f"Resume PDF has more than {MAX_PDF_PAGES} pages."
                )

            text_parts = []
            total = 0

            for page in reader.pages:
                page_text = page.extract_text() or ""
                text_parts.append(page_text)
                total += len(page_text)

                if total > MAX_TEXT_CHARS:
                    break

        except PdfReadError as error:
            raise ValueError("The PDF file could not be read.") from error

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

    extracted_text = extracted_text.strip()[:MAX_TEXT_CHARS]

    if not extracted_text:
        raise ValueError(
            "No readable text found in the resume."
        )

    return extracted_text
