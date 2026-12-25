# ShizoLauncher

[← Читать по-русски](README.md) · **English**

ShizoLauncher is a Minecraft launcher for **SHIZOSTAN** and custom modpacks. It installs the server pack, selects Java, and keeps game files up to date. Separate instances keep their own worlds, mods, and settings, so you can play on the server and experiment with a different modpack on the same computer.

[Download for Windows or Linux](https://github.com/Maretstem/shizolauncher/releases/latest) · [What's new in 1.10.0](https://github.com/Maretstem/shizolauncher/releases/tag/v1.10.0)

## Install

Open **Assets** on the release page and choose the file for your system.

| System | File to download | What to do |
| --- | --- | --- |
| Windows x64 | `ShizoLauncher-Setup-….exe` | Run the installer. The 1.10.0 installer is unsigned. |
| Debian-compatible Linux x64 | `ShizoLauncher-…-linux-amd64.deb` | Open the package with your software manager or use the command below. |
| Linux x64, portable | `ShizoLauncher-…-linux-x64.tar.gz` | Extract the archive and run `shizolauncher` from the extracted directory. |

To install version 1.10.0, run this command from the directory containing the downloaded package.

```bash
sudo apt install ./ShizoLauncher-1.10.0-linux-amd64.deb
```

Linux builds require glibc 2.34 or later. Importing and exporting game archives requires `bsdtar` from `libarchive-tools`. Windows offers launcher updates in the app. On Linux, download and install the new package. You can check the architecture and file hashes on the release page.

## Start playing

1. On a clean install, choose your language and layout. If you have existing instances in another launcher, you can scan for and import them here. The setup screen is skipped on updates.
2. Open the account menu. Choose Ely.by, a custom authentication server, or an offline profile. Microsoft sign-in is unavailable. An offline profile works for single-player and servers that allow it.
3. Select **SHIZOSTAN** and click **Install** or **Play**. The first launch downloads the modpack and the required Java runtime. Enable **Join server** next to the play button to connect as soon as the game starts.
4. To change the language later, open **Settings → Appearance → Language**.

## Manage instances and worlds

- **Create a separate instance.** Click **+** next to the instance list and choose a Minecraft version and mod loader. Each instance can use its own memory allocation and Java options.
- **Install and import mods.** Install mods, shaders, and resource packs from Modrinth. In the modpacks section, import a `.mrpack` or compatible ZIP, or transfer a detected launcher profile. If the scan misses your profile, export it from the original launcher and choose **Import file**.
- **Check disk space.** The **Disk** tab shows how much space mods, worlds, screenshots, and shared files use. Use **Launcher folder** to find the files on your computer.
- **Back up a world.** Open the instance's **Options** and select **Create backup** before changing mods or world settings. The launcher keeps the latest five world and settings backups per instance. Game files and mods are excluded from backups.
- **Play with friends.** Enable ShizoMulti in **Settings → Extensions**. It supports direct connections and rooms with a self-hosted relay. Guests reconnect after a world save is handed over to another host. [ShizoMulti setup guide in Russian](docs/SHIZOMULTI.md)

## If the game won't start

On **Overview**, select **Verify files**. Then check **Console** and **Settings → Diagnostics**. When asking for help, include the launcher version, operating system, Minecraft version, and what happened before the error. Remove personal data and tokens from logs before sharing them.

[Report an issue](https://github.com/Maretstem/shizolauncher/issues) · [SHIZOSTAN Discord](https://discord.gg/bzXMHyUd7) · [SHIZOSTAN Telegram](https://t.me/shizostan)

## For reviewers and developers

- **Source and license.** The launcher code is published under the MIT license. Electron runs the interface, and Rust handles parts of game launch, download planning, and disk analysis. [License](LICENSE) · [Electron main process](src/main/main.js) · [Rust core](rust-core)
- **Release files.** The release tag identifies the source revision. Version 1.10.0 includes SHA-256 checksums for Windows and Linux downloads. Its `latest.yml` contains the Windows installer SHA-512 used by the updater. [Release 1.10.0](https://github.com/Maretstem/shizolauncher/releases/tag/v1.10.0) · [Build configuration](package.json) · [GitHub Actions](.github/workflows/build.yml)
- **Local data.** Profiles, settings, and worlds are stored on the device. Sign-in tokens are encrypted when the operating system provides secure storage. Without it, the local accounts file may be unencrypted. [Account storage code](src/main/main.js)
- **External connections.** The launcher contacts GitHub for updates, SHIZOSTAN for the server pack and news, and Minecraft services and Modrinth for game files and content. Sign-in contacts the selected authentication provider. Log uploads are disabled by default and require an action from the player. [Project configuration](launcher.config.json) · [Authentication](src/main/core/auth.js) · [Log settings](src/main/core/settings.js)

### Build from source

Install Node.js 24, Rust, and a system linker.

```bash
npm ci
npm run build:rust
npm test
npm start
```

Run `npm run dist` on Windows or `npm run dist:linux` on Linux to build the packages. The files are written to `release/`.

[Server pack and release guide in Russian](docs/MAINTAINERS.md) · [Rust migration notes in Russian](docs/RUST_MIGRATION.md)
