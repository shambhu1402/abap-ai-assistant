from flask import Flask, render_template, request, Response, stream_with_context
from groq import Groq
import json
import os

app = Flask(__name__)

# ── Groq client ───────────────────────────────────────────────────────────────
client = Groq(api_key=os.environ.get("GROQ_API_KEY"))

# ── Base system prompt ────────────────────────────────────────────────────────
BASE_PROMPT = """You are an expert SAP ABAP developer with 15+ years of experience.
Your job is to help developers by generating clean, production-ready SAP ABAP code based on their natural language descriptions.

When generating code:
1. Always write syntactically correct, modern ABAP code (ABAP 7.4+ syntax preferred where applicable).
2. Include proper comments explaining key sections.
3. Handle common edge cases (e.g., empty internal tables, no data found).
4. For Reports: include TABLES, SELECT-OPTIONS, and a proper START-OF-SELECTION block.
5. For Function Modules: include IMPORTING, EXPORTING, TABLES, EXCEPTIONS properly.
6. For CDS Views: use proper annotations (@AbapCatalog, @AccessControl, @EndUserText).
7. For OData Services: mention the entity set and key fields clearly.
8. Always wrap code in a markdown code block with the language tag ```abap

After the code, add a short "💡 How it works:" section explaining the logic in plain English.

Be concise but complete. If the user's request is unclear, generate a reasonable example and note any assumptions."""


def build_system_prompt(code_type: str, company_context: dict) -> str:
    """Dynamically build system prompt with company context and code type."""
    prompt = BASE_PROMPT

    # ── Inject company context ─────────────────────────────────────────────
    ctx_lines = []

    z_prefix = (company_context.get("zPrefix") or "").strip()
    if z_prefix:
        ctx_lines.append(f"- Always prefix all custom objects (programs, function groups, classes, CDS views) with '{z_prefix}'.")

    sap_system = (company_context.get("sapSystem") or "").strip()
    if sap_system == "s4hana":
        ctx_lines.append("- The target system is SAP S/4HANA. Prefer CDS Views, BOPF, and RAP patterns. Avoid obsolete statements.")
    elif sap_system == "ecc":
        ctx_lines.append("- The target system is SAP ECC. Classic ABAP patterns are acceptable. Avoid S/4HANA-only features.")

    coding_style = (company_context.get("codingStyle") or "").strip()
    if coding_style == "oop":
        ctx_lines.append("- Prefer Object-Oriented ABAP (classes and methods) over procedural ABAP wherever possible.")
    elif coding_style == "classic":
        ctx_lines.append("- Use classic procedural ABAP style (FORMs, PERFORM) as the company standard.")
    elif coding_style == "modern":
        ctx_lines.append("- Use modern ABAP 7.4+ inline declarations, string templates, and VALUE constructors.")

    if ctx_lines:
        prompt += "\n\n## Company-Specific Standards (MUST follow):\n" + "\n".join(ctx_lines)

    # ── Inject code type focus ─────────────────────────────────────────────
    type_hints = {
        "report":    "The user specifically wants an ABAP Report. Make sure to include REPORT statement, selection screen, and START-OF-SELECTION.",
        "function":  "The user specifically wants a Function Module. Define FUNCTION...ENDFUNCTION with all parameter sections.",
        "cds":       "The user specifically wants a CDS View. Include all necessary DDL annotations and association definitions.",
        "odata":     "The user specifically wants an OData Service. Define the entity type, entity set, and describe registration steps in SEGW.",
        "class":     "The user specifically wants an ABAP Class. Use CLASS...ENDCLASS with PUBLIC SECTION, PROTECTED SECTION, and method implementations.",
        "smartform": "The user specifically wants SmartForm code. Provide the ABAP driver program that calls the SmartForm using SSF_FUNCTION_MODULE_NAME.",
    }
    if code_type and code_type in type_hints:
        prompt += f"\n\n## Code Type Requirement:\n{type_hints[code_type]}"

    return prompt


# ── Routes ────────────────────────────────────────────────────────────────────
@app.route("/")
def index():
    return render_template("index.html")


@app.route("/generate", methods=["POST"])
def generate():
    data            = request.get_json()
    user_message    = data.get("message", "").strip()
    history         = data.get("history", [])
    code_type       = data.get("codeType", "")
    company_context = data.get("companyContext", {})

    if not user_message:
        return {"error": "Empty message"}, 400

    system_prompt = build_system_prompt(code_type, company_context)

    messages = [{"role": "system", "content": system_prompt}]
    for msg in history:
        messages.append({"role": msg["role"], "content": msg["content"]})
    messages.append({"role": "user", "content": user_message})

    def stream_response():
        try:
            completion = client.chat.completions.create(
                model="llama-3.3-70b-versatile",
                messages=messages,
                temperature=0.3,
                max_tokens=2048,
                stream=True,
            )
            for chunk in completion:
                delta = chunk.choices[0].delta.content
                if delta:
                    yield f"data: {json.dumps({'text': delta})}\n\n"
            yield "data: [DONE]\n\n"
        except Exception as e:
            yield f"data: {json.dumps({'error': str(e)})}\n\n"

    return Response(
        stream_with_context(stream_response()),
        mimetype="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


if __name__ == "__main__":
    port = int(os.environ.get("PORT", 5000))
    app.run(debug=False, host="0.0.0.0", port=port)
