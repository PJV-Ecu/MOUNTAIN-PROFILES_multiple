# TOPO // TERMINAL — Global Elevation Profile & Art Studio

A self-contained, zero-backend web application evolved from `[R Script for Generating Stylized Elevation Profiles](https://github.com/PJV-Ecu/elevationProfileR.R)` for generating geodesic mountain, volcano, caldera, and canyon elevation profiles anywhere on Earth.


https://github.com/user-attachments/assets/fdb7ba68-3cee-44a8-bc5a-27956bedc37e

## Key Capabilities

- **Two-Point Geodesic Transects (`Point A → Point B`)**: Enter decimal or DMS coordinates, paste coordinate pairs, or click two points directly on the interactive map.
- **Single-Peak + Radius Shortcut (`Peak ± Radius`)**: Provide a single summit coordinate, scan radius (`km`), and azimuth (`W→E`, `N→S`, `SW→NE`, `NW→SE`) to automatically compute flanking endpoints.
- **Multi-Profile Overlay & Ridgeline Comparison**: Overlay multiple independent transects on one chart, paste bulk CSV batches, and align X-axes by **Summit (`0 km`)**, **Midpoint (`0 km`)**, or **Transect Start (`0 → D km`)**.
- **Curated Landmark Collections**:
  - *Ecuadorian Andes (8 Volcanoes)* — Pre-cached for instant offline/zero-latency startup
  - *World Volcanoes (Shield vs. Stratovolcano)* — Kilimanjaro, Popocatépetl, Rainier, Mauna Loa, Fuji, Etna
  - *Iconic Summits & Great Ranges* — Everest, K2, Aconcagua, Denali, Mont Blanc, Matterhorn
  - *Calderas & Canyons (2-Point Transects)* — Quilotoa, Ngorongoro, Crater Lake, Grand Canyon (Rim-to-Rim)
- **Interactive Map Companion**: Keyless public basemaps (*Dark Terminal Topo*, *Dark Minimal Canvas*, *OpenTopoMap Contours*, *Esri Satellite*), draggable `A`/`B` markers, live geodesic distance preview, and synchronized chart-to-map hover tracking.
- **Artistic Themes & Publication Exports**:
  - *Retro Terminal (Multicolor Neon)*, *Classic CRT Green*, *Amber Phosphor*, and *Archival Print (Light)*
  - **300 DPI PNG** (`4800 × 2700 px`, 16:9), **Vector SVG**, **CSV Dataset**, and **Self-Contained Shareable URLs** (`#s=...`).

## Running Locally

Because the app has **no build step and no server backend**, you can launch it in two ways:

1. **Local HTTP Server (Recommended):**
   ```bash
   python3 -m http.server 8080
   ```
   Then open `http://localhost:8080` in your browser.

2. **Direct File Open:**
   Double-click `index.html` directly from your file manager.

## Deploying & Sharing (Free Static Hosting)

Upload or connect this folder (`index.html`, `css/`, `js/`) to any static host:

- **GitHub Pages**: Push this repository to GitHub → *Settings → Pages → Deploy from branch (`main` / root)*.
- **Netlify Drop**: Drag and drop the project folder onto `https://app.netlify.com/drop` for an instant public URL.
- **Cloudflare Pages / Vercel**: Import the repository with **Build Command: *(none)*** and **Output Directory: `.`**.

## How to Cite

If you use **TOPO // TERMINAL** (or the accompanying R script) for research, teaching, presentations, maps, or artwork, please cite this repository as follows:

**APA / Text Format:**
> Jarrín-V., P. (2026). *TOPO // TERMINAL: Global Elevation Profile & Art Studio* [Computer software]. GitHub. https://github.com/PJV-Ecu/MOUNTAIN-PROFILES_multiple

**BibTeX:**
```bibtex
@software{jarrinv2026topoterminal,
  author       = {Jarr{\'i}n-V., Pablo},
  title        = {{TOPO // TERMINAL: Global Elevation Profile \& Art Studio}},
  year         = {2026},
  publisher    = {GitHub},
  url          = {https://github.com/PJV-Ecu/MOUNTAIN-PROFILES_multiple}
}
```
