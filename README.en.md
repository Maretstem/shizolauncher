# ShizoLauncher

[Русский](README.md)

ShizoLauncher installs and updates the **SHIZOSTAN** Minecraft modpack. It also lets you create separate Minecraft instances, install content from Modrinth, and import existing worlds and modpacks. The launcher supports English and Russian, along with Ely.by, custom authentication servers, and offline profiles.

## Download and install

Choose a build from [GitHub Releases](https://github.com/Maretstem/shizolauncher/releases).

- **Windows x64** — run the `.exe` installer. The 1.10.0 installer is unsigned.
- **Linux x64** — install the `.deb` with `sudo apt install ./ShizoLauncher-1.10.0-linux-amd64.deb`, or extract the `.tar.gz` and run `shizolauncher` from the extracted directory. The Linux build requires glibc 2.34 or later.

On a clean installation, pick a language and either the standard launcher or the classic grid. Existing profiles keep their settings when the launcher is updated.

## Features

- Separate instances with their own mods, worlds, Java, memory, and launch settings.
- Modrinth search and installation, plus imports from launcher profiles and supported modpack archives.
- A Disk tab that breaks down space used by mods, worlds, screenshots, and shared files.
- World backup, restore, and deletion.
- Optional [ShizoMulti](docs/SHIZOMULTI.md) for direct multiplayer or rooms that use a self-hosted relay and support passing a saved world to the next host.

## Build from source

Install Node.js, Rust, and a system linker, then run `npm ci` and `npm run build:rust`. Run `npm start` to open the launcher locally. Use `npm run dist` on Windows or `npm run dist:linux` on Linux to build the installer packages. The [Russian README](README.md) covers server pack setup and publishing.
