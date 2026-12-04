# Test fixtures

This repository intentionally contains **no photos of real people**. The project is about not capturing people's faces without consent, so the test suite does not ship any.

## Face photos for the real-model browser tests

Most browser tests use a synthetic canvas "camera" and a stubbed detector, so they run without any faces. The tests that exercise the real face detection and recognition models need two photos, which you provide locally:

| File | Contents |
| --- | --- |
| `tests/fixtures/faces/portrait.png` (or `.jpg`) | Exactly one clear, front-facing face. |
| `tests/fixtures/faces/group.png` (or `.jpg`) | Two or more faces, **none of them the portrait's person**. |

Use only photos of people who have agreed to this use, or synthetic (generated) faces. When these files are missing, the affected tests are reported as **skipped**, not failed.

`tests/fixtures/faces/` is listed in `.gitignore` so that personal photos are not committed by accident. If your team decides to commit consenting or synthetic samples, remove that line and record their source and consent here.
