<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/logo-en-dark.png" />
  <img src="./docs/assets/logo-en.png" alt="Awraq" height="84" />
</picture>

An open-source PDF reader for researchers and students.

[العربية](./README.md) | English

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/preview-dark.png" />
  <img src="./docs/assets/preview-light.png" alt="Awraq interface" width="900" />
</picture>

</div>

## About

Awraq is a free, open-source desktop application for reading academic papers, taking notes and organizing research findings. It supports Arabic and English, with particular attention to Arabic text extraction and reading direction.

Annotations are saved directly in the PDF file, so you can keep your notes with the paper without relying on a separate database. You can also export the document and your notes for use with other research tools, including AI assistants.

<details>
<summary>Light and dark modes</summary>
<p align="center">
  <img src="./docs/assets/preview-light.png" alt="Light mode" width="48%" />
  <img src="./docs/assets/preview-dark.png" alt="Dark mode" width="48%" />
</p>
</details>

## Features

- Highlight, underline or strike through text, add comments, sticky notes, free text and freehand drawings.
- Organize annotations with categories and sub-tags, such as `Research Questions > RQ1`, and add a note to each annotation.
- Save annotations directly in the PDF using standard PDF annotations (ISO 32000-1), with automatic and manual saving.
- Read Arabic and English documents, including mixed-direction text, with support for repairing broken Arabic text mappings (`ToUnicode`).
- Switch between light and dark modes, with an option to reduce page brightness while reading.
- Copy or export content in Markdown, XML or HTML, including annotations. Save an annotated PDF as well. Markdown export includes paragraph and table reconstruction.

## Download

Awraq is intended for Windows and macOS. Installers will be available on the [Releases page](https://github.com/Abdullah-Alamodi/awraq/releases) once published.

| Platform | Architecture | Installer |
| --- | --- | --- |
| Windows 10 / 11 | x64 | `.exe` / `.msi` |
| macOS | Apple Silicon | `.dmg` |
| macOS | Intel | `.dmg` |

Until installers are published, you can build Awraq from source.

## Build from source

### Requirements

- Node.js 20 or later
- Rust and Cargo ([rustup](https://rustup.rs/))
- [Tauri v2 prerequisites](https://v2.tauri.app/start/prerequisites/) for your operating system

Clone the repository and install the dependencies:

```bash
git clone https://github.com/Abdullah-Alamodi/awraq.git
cd awraq
npm install
```

Run the app in development mode:

```bash
npm run tauri dev
```

Build an installer for your operating system:

```bash
npm run tauri build
```

## Keyboard shortcuts

| Shortcut | Action |
| --- | --- |
| `Ctrl + S` / `Cmd + S` | Save annotations |
| `Ctrl + Scroll` / `Cmd + Scroll` | Zoom in or out |
| `Ctrl + +` / `Ctrl + -` / `Ctrl + 0` | Zoom in, zoom out or reset zoom |
| `Esc` | Close the annotation toolbar or exit the current annotation mode |

## Tech stack

- Desktop: Tauri v2 and Rust
- Frontend: React 19, TypeScript, Tailwind CSS and Zustand
- PDF: PDF.js v4 and pdf-lib
- Arabic text and localization: arabic-pdf-repair, bidi-js and i18next

## Feedback and contributions

Bug reports, suggestions and pull requests are welcome. You can report an issue or request a feature through [GitHub Issues](https://github.com/Abdullah-Alamodi/awraq/issues).

## License

Awraq is released under the [MIT License](./LICENSE).
