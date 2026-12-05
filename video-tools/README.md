# Video tools

Scripts that render the FreshShield explainer videos (pure Python, no 3D software needed).

    py -3.11 -m venv .venv
    .venv\Scripts\pip install pillow numpy imageio imageio-ffmpeg
    .venv\Scripts\python cinematic.py      ..\FreshShield-cinematic-explainer.mp4 ..\frontend\public\logo.png
    .venv\Scripts\python process_video.py  ..\FreshShield-process-video.mp4      ..\frontend\public\logo.png

- cinematic.py     - 90 s, 1920x1080, dark industrial style, 8 scenes (uses all CPU cores)
- process_video.py - 45 s, 1280x720, light theme pipeline animation

Add a third argument with comma-separated seconds (e.g. `5,30,60`) to render preview PNG stills instead.
Fonts: Bahnschrift / Segoe UI / Consolas (bundled with Windows).
