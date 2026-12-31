import io
import json
import os
import shutil
import subprocess
import tempfile

from pathlib import Path
from google.genai import types

from dotenv import load_dotenv
from google import genai
from fastapi import FastAPI, UploadFile, File, HTTPException
from pydantic import BaseModel
import pymupdf as fitz
from docx import Document
from pptx import Presentation

load_dotenv()

MAX_CHARS = 8000
API_KEY = os.getenv("GEMINI_API_KEY")

app = FastAPI(title="Classeur de cours")

client = genai.Client(api_key=API_KEY)

# Liste fermée des matières
MATIERES = [
    "système d'information",
    "algorithmique",
    "microprocesseur",
    "mathématiques",
    "réseaux",
    "systèmes d'exploitation",
]

# ========== Modèles Pydantic ==========


class ClassificationResult(BaseModel):
    matieres: list[str]
    principale: str
    confiance: float
    ambigu: bool
    raison: str


# ========== Prompt optimisé ==========


def build_prompt(titre: str, description: str) -> str:
    return f"""
Tu es un classifieur expert de cours informatiques.
Ta seule tâche est d’attribuer une ou deux matières parmi la liste fermée ci-dessous.

### Matières autorisées
- système d'information
- algorithmique
- microprocesseur
- mathématiques
- réseaux
- systèmes d'exploitation

### Règles strictes
1. Réponds UNIQUEMENT avec un JSON valide, sans texte avant ou après.
2. Choisis la matière la plus précise possible.
3. En cas d’ambiguïté :
   - Privilégie la matière dominante.
   - Si deux matières sont vraiment équilibrées, renvoie les deux triées par importance.
4. Si aucune matière ne correspond clairement → utilise "autre".
5. Donne toujours un score de confiance entre 0 et 1.

### Format de réponse obligatoire
{{
  "matieres": ["matiere1"],
  "principale": "matiere1",
  "confiance": 0.92,
  "ambigu": false,
  "raison": "explication très courte"
}}

### Cours à classer
Titre: {titre}
Contenu: {description}
"""


class OCRUnavailableError(RuntimeError):
    pass


def extract_text(filename: str, content: bytes, max_chars: int = MAX_CHARS) -> str:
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
                raise RuntimeError(
                    "LibreOffice est nécessaire pour lire les fichiers .ppt."
                )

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


@app.get("/")
def root():
    return {
        "message": "API de classification de cours prête",
        "endpoint": "/classify-course",
    }


def extract_json(text: str) -> dict[str, object]:
    text = text.strip()
    decoder = json.JSONDecoder()
    for index, character in enumerate(text):
        if character == "{":
            try:
                data, _ = decoder.raw_decode(text, index)
            except json.JSONDecodeError:
                continue
            if isinstance(data, dict):
                return data

    raise ValueError("Impossible d'extraire un JSON valide")

@app.post("/classify-course", response_model=ClassificationResult)
async def classify_course(
    file: UploadFile = File(...),
):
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
        raise HTTPException(
            status_code=422, detail="Impossible de lire le contenu du fichier."
        )

    if len(texte.strip()) < 20:
        raise HTTPException(
            status_code=422,
            detail="Le document contient trop peu de texte exploitable (ex: PDF scanné).",
        )

    try:
        prompt = build_prompt(file.filename, texte)

        MODELS = ["gemini-3.8-flash", "gemini-3.5-flash-lite", "gemini-4-hydrogen"]

        for model_name in MODELS:
            try:
                response = client.models.generate_content(
                    model=model_name,
                    contents=prompt,
                    config=types.GenerateContentConfig(
                        temperature=0.1,
                        max_output_tokens=250,
                        response_mime_type="application/json"
                    )
                )
                break
            except Exception as e:
                print(f"Échec avec {model_name} : {e}")
                continue
        else:
            raise HTTPException(
                status_code=503, detail="Tous les modèles Gemini ont échoué"
            )

        raw = response.text
        if not isinstance(raw, str):
            raise ValueError("Le modèle n'a renvoyé aucun texte")
        data = extract_json(raw)

        principale = data.get("principale", "autre")
        if principale not in MATIERES and principale != "autre":
            principale = "autre"

        matieres = data.get("matieres", [principale])
        # Nettoyage des matières
        matieres = [m for m in matieres if m in MATIERES or m == "autre"][:2]
        if not matieres:
            matieres = [principale]

        return ClassificationResult(
            matieres=matieres,
            principale=principale,
            confiance=float(data.get("confiance", 0.5)),
            ambigu=bool(data.get("ambigu", False)),
            raison=str(data.get("raison", ""))[:200]
        )
    except HTTPException:
        raise
    except ValueError as e:
        raise HTTPException(
            status_code=502,
            detail="Le modèle n'a pas renvoyé de réponse JSON exploitable.",
        ) from e
    except Exception as e:
        raise HTTPException(
            status_code=500, detail=f"Erreur lors de la classification : {str(e)}"
        )


def runApp():
    import uvicorn

    uvicorn.run("classeur.main:app", host="0.0.0.0", port=8000, reload=True)
