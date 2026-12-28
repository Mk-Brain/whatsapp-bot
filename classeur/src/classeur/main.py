import io
import shutil
import subprocess
import tempfile
from contextlib import asynccontextmanager
from pathlib import Path
from fastapi import FastAPI, UploadFile, File, Form, HTTPException
from transformers import pipeline
import fitz  # PyMuPDF
from docx import Document
from pptx import Presentation


ml_models = {}

@asynccontextmanager
async def lifespan(app: FastAPI):
    # Charge le modèle une seule fois en mémoire au démarrage de l'API (~1.1 Go de RAM)
    print("Chargement du modèle de classification...")
    ml_models["classifier"] = pipeline(
        "zero-shot-classification",
        model="MoritzLaurer/mDeBERTa-v3-base-xnli-multilingual-nli-2mil7",
        device=-1  # Force l'exécution sur CPU
    )
    print("Modèle chargé avec succès.")
    yield
    ml_models.clear()
    print("Modèle déchargé de la mémoire.")

app = FastAPI(lifespan=lifespan)


class OCRUnavailableError(RuntimeError):
    pass


def extract_text(filename: str, content: bytes, max_chars: int = 2000) -> str:
    ext = filename.lower().split(".")[-1]
    extracted = []

    if ext == "pdf":
        with fitz.open(stream=content, filetype="pdf") as doc:
            for page in doc:
                page_text = page.get_text()
                if not page_text.strip() and page.get_images(full=True):
                    if shutil.which("tesseract") is None:
                        raise OCRUnavailableError(
                            "Tesseract est nécessaire pour extraire le texte des PDF scannés."
                        )
                    text_page = page.get_textpage_ocr(
                        language="fra+eng",
                        dpi=300,
                        full=True,
                    )
                    page_text = page.get_text(textpage=text_page)
                extracted.append(page_text)
                if sum(len(t) for t in extracted) >= max_chars:
                    break
    elif ext == "docx":
        doc = Document(io.BytesIO(content))
        extracted = [p.text for p in doc.paragraphs if p.text.strip()]
    elif ext in ("ppt", "pptx"):
        if ext == "ppt":
            office = shutil.which("libreoffice") or shutil.which("soffice")
            if office is None:
                raise RuntimeError("LibreOffice est nécessaire pour lire les fichiers .ppt.")

            with tempfile.TemporaryDirectory() as temp_dir:
                temp_path = Path(temp_dir)
                source_path = temp_path / "input.ppt"
                output_dir = temp_path / "converted"
                output_dir.mkdir()
                source_path.write_bytes(content)
                subprocess.run(
                    [
                        office,
                        "--headless",
                        f"-env:UserInstallation={(temp_path / 'profile').as_uri()}",
                        "--convert-to",
                        "pptx",
                        "--outdir",
                        str(output_dir),
                        str(source_path),
                    ],
                    check=True,
                    capture_output=True,
                    text=True,
                    timeout=60,
                )
                converted_path = output_dir / "input.pptx"
                if not converted_path.exists():
                    raise RuntimeError("La conversion du fichier .ppt a échoué.")
                content = converted_path.read_bytes()

        prs = Presentation(io.BytesIO(content))
        for slide in prs.slides:
            for shape in slide.shapes:
                if hasattr(shape, "text") and shape.text.strip():
                    extracted.append(shape.text)
    else:
        raise ValueError(f"Format non supporté : .{ext}")

    return "\n".join(extracted)[:max_chars]



@app.post("/classify-course/")
async def classify_course(
    file: UploadFile = File(...),
    
):
    matieres = [
    "système d'information", "algorthimique", "microprocesseur", "mathématiques", "réseaux", "systèmes d'exploitation",
]
    if not file.filename:
        raise HTTPException(status_code=400, detail="Fichier manquant.")

    content = await file.read()
    try:
        texte = extract_text(file.filename, content)
    except OCRUnavailableError as e:
        raise HTTPException(status_code=422, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception:
        raise HTTPException(status_code=422, detail="Impossible de lire le contenu du fichier.")

    if len(texte.strip()) < 20:
        raise HTTPException(status_code=422, detail="Le document contient trop peu de texte exploitable (ex: PDF scanné).")

    # Si l'appelant envoie les matières séparées par des virgules dans un seul champ Form
    if len(matieres) == 1 and "," in matieres[0]:
        matieres = [m.strip() for m in matieres[0].split(",") if m.strip()]

    result = ml_models["classifier"](texte, candidate_labels=matieres)

    return {
        "fichier": file.filename,
        "matiere_principale": result["labels"][0],
        "confiance": round(result["scores"][0], 4),
        "details": dict(zip(result["labels"], [round(s, 4) for s in result["scores"]]))
    }


def runApp():
    import uvicorn
    uvicorn.run("classeur.main:app", host="0.0.0.0", port=8000, reload=True)