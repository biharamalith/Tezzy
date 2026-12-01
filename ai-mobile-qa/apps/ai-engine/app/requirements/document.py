"""Plain text from an SRS document: PDF, Word (.docx), Markdown or text."""
import io
import re
import zipfile
from xml.etree import ElementTree

SUPPORTED = (".pdf", ".docx", ".md", ".markdown", ".txt")

_W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"


class DocumentError(ValueError):
	"""The file cannot be read as an SRS (wrong type, damaged, or no text)."""


def _pdf_text(data: bytes) -> str:
	try:
		from pypdf import PdfReader
	except ImportError as e:  # pragma: no cover - listed in requirements.txt
		raise DocumentError("Reading PDFs needs the pypdf package: pip install pypdf") from e
	try:
		reader = PdfReader(io.BytesIO(data))
		if reader.is_encrypted:
			reader.decrypt("")
		pages = [page.extract_text() or "" for page in reader.pages]
	except Exception as e:
		raise DocumentError(f"Cannot read this PDF: {e}") from e
	return "\n\n".join(f"[Page {i}]\n{t.strip()}" for i, t in enumerate(pages, 1) if t.strip())


def _docx_text(data: bytes) -> str:
	"""Paragraphs and table rows of word/document.xml, in order. Headings keep a '#'."""
	try:
		with zipfile.ZipFile(io.BytesIO(data)) as z:
			root = ElementTree.fromstring(z.read("word/document.xml"))
	except (zipfile.BadZipFile, KeyError, ElementTree.ParseError) as e:
		raise DocumentError(f"Cannot read this Word file: {e}") from e

	body = root.find(f"{_W}body")
	if body is None:
		return ""

	def para_text(p) -> str:
		return "".join(t.text or "" for t in p.iter(f"{_W}t")).strip()

	lines = []
	for block in body:
		if block.tag == f"{_W}p":
			text = para_text(block)
			if not text:
				continue
			style = block.find(f"{_W}pPr/{_W}pStyle")
			is_heading = style is not None and "heading" in (style.get(f"{_W}val") or "").lower()
			lines.append(f"# {text}" if is_heading else text)
		elif block.tag == f"{_W}tbl":
			for row in block.iter(f"{_W}tr"):
				cells = [" ".join(para_text(p) for p in cell.iter(f"{_W}p")).strip() for cell in row.iter(f"{_W}tc")]
				if any(cells):
					lines.append(" | ".join(cells))
	return "\n".join(lines)


def document_text(filename: str, data: bytes) -> str:
	"""The document's text, whitespace tidied. Raises DocumentError when there is none."""
	name = filename.lower()
	if name.endswith(".pdf"):
		text = _pdf_text(data)
	elif name.endswith(".docx"):
		text = _docx_text(data)
	elif name.endswith((".md", ".markdown", ".txt")):
		text = data.decode("utf-8", errors="replace")
	else:
		raise DocumentError(f"Unsupported file type. Use one of: {', '.join(SUPPORTED)}")

	text = re.sub(r"[ \t]+", " ", text)
	text = re.sub(r"\n{3,}", "\n\n", text).strip()
	if len(text) < 40:
		raise DocumentError(
			"No text found in this document. If it is a scanned PDF, export it as text or Word first."
		)
	return text
