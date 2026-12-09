# ACE-Step compatibility research

Upstream main inspected 2026-11-30; installed Windows revision unknown.

- `acestep/inference.py`: cover noise strength ranges from pure noise at 0 to closest source at 1. Do not assume 1 replaces vocals successfully.
- `acestep/api/http/release_task_models.py` and `release_task_request_builder.py`: cover noise is exposed; repaint range, semantic audio codes and analysis flags exist in current upstream. The request model does not expose Flow-Edit Morph fields, although the Python inference layer does. Do not send them blindly.
- `docs/en/API.md`: repaint is a separate task type; use installed API contract detection before exposing it.
- Upstream releases document source duration locking for cover/repaint and fixes for code-only source tasks. The user's installed revision is unknown.
- Repaint strength descriptions conflict between inference.py and HTTP schema. Trace actual handler semantics before exposing the control.
- Native CPU offload is not proof of zero GPU residency. This release conservatively stops only the managed engine before Ollama inference; an external engine must be closed manually. Process exit and port closure do not prove GPU memory release; Windows measurement remains necessary.

Sources:
https://github.com/ace-step/ACE-Step-1.5/blob/main/acestep/inference.py
https://github.com/ace-step/ACE-Step-1.5/blob/main/acestep/api/http/release_task_models.py
https://github.com/ace-step/ACE-Step-1.5/blob/main/acestep/api/http/release_task_request_builder.py
https://github.com/ace-step/ACE-Step-1.5/blob/main/docs/en/API.md
https://github.com/ace-step/ACE-Step-1.5/releases
