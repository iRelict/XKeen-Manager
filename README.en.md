# XKeen Manager v1.7.0

[Русский README](README.md) · [Detailed guide in Russian](INSTALL.md) · [Changelog](CHANGELOG.md) · [Screenshots](#screenshots) · [MIT license](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.md)

XKeen Manager is a local web interface for an existing XKeen and Xray setup on Keenetic and Netcraze devices with Entware. The interface uses lighttpd and CGI. You can switch between Russian and English, and the browser remembers your choice.

## [One-command setup](INSTALL.md#мастер-установки-одной-командой)

Copy the entire line from the [v1.7.0 command file](https://github.com/iRelict/XKeen-Manager/releases/download/v1.7.0/xkeen-manager-v1.7.0-command.txt) and run it as `root` in an interactive Entware SSH session on the router. Back up your configuration first.

Run `sh install.sh auto` inside the extracted package for a first install or an upgrade. It checks Entware dependencies, preserves existing HTTPS and keeps custom cron intervals.

## Quick start

Download **`xkeen-manager-v1.7.0.tar.gz`** and the matching `.sha256` file. Verify the archive with `sha256sum -c xkeen-manager-v1.7.0.tar.gz.sha256`. Back up your configuration and follow the [installation checklist](INSTALL.md#перед-запуском). Run one command from the extracted directory:

| Task | Command |
| --- | --- |
| First install on a working XKeen and Xray system | `sh install.sh install` |
| Update an existing installation, including 1.6.16, or reinstall with retained state | `sh install.sh update` |
| Configure HTTPS for an installed panel | `sh install.sh https` |
| Remove program files and retain user data | `sh uninstall.sh` |

### What's new in 1.7.0

The dashboard shows VPN speed, traffic dates and failover progress. Source colors follow Xray rule order. Settings include HTTPS profile export and import, a manual update check and an activity log.

## Features

- **VPN profiles.** Create and edit profiles, switch VPN connections manually, check availability, and view traffic statistics. [VPN failover](INSTALL.md#резервирование-vpn) switches to a verified backup after three consecutive failures. Optional automatic return requires six consecutive successful checks of the primary VPN at two-minute intervals. Manually selecting the backup keeps it active. Configure [Telegram and SMTP](INSTALL.md#уведомления-о-переключении-vpn) independently.
- **Routing.** Use `selective` or `foreign` mode, save routing profiles, and apply draft settings separately from updating a saved profile. Assign categories to VPN, direct, block, or disabled. In `foreign` mode, selective VPN assignments are kept for when you return to `selective`.
- **Custom rules.** Route domains and IPs via VPN, route them directly, or block them. Import and list selection are available for all six fields. Optional ad and tracker blocking uses available DAT categories and the Xray `blackhole` outbound. The routing editor shows the live `private` and `ru` exceptions next to the sources.
- **DAT sources.** View descriptions and repository links, browse categories, search by country code or name, and validate or update databases. Databases can be removed when nothing depends on them.

## Requirements

- A working Entware installation, existing `/opt/sbin/xkeen` and `/opt/sbin/xray`, a supported `/opt/etc/xray/configs/05_routing.json`, and the DAT files referenced by the routing rules and template in `/opt/etc/xray/dat`.
- Administrator access to Entware and enough space under `/opt` for the installed files, temporary files, and backup copies. Install and update require `sh`, `jq`, `flock`, and standard filesystem utilities. Removal uses `sh`, `flock`, and filesystem utilities.
- The running manager also uses `awk`, `timeout`, `sha256sum`, `md5sum`, `base64`, `readlink -f`, and `date -r`. VPN checks require `curl` with SOCKS5 support, `netstat`, and an available loopback port `18081`. Remote DAT downloads use HTTPS and require `curl` with working certificate validation. Downloads by URL also use `nslookup`.
- An authenticated lighttpd/CGI route for `/opt/share/www/xkeen-manager/`. CGI expects the authenticated user `admin` and compares the HTTP `Host` header with `XKM_ALLOWED_HOST` set by lighttpd for that route. Include a non-default port in the configured address. The CGI process needs access to manager state and XKeen configuration. Traffic statistics use the local Xray API at `127.0.0.1:10085`. Set up the web server and scheduled jobs separately.

## Install, update, and remove

Keep `install.sh`, `uninstall.sh`, `install.manifest`, `defaults/`, `opt/` and `tools/` together. For a first install, use a complete routing template from this device. If the live routing has already been filtered, pass a full backup with `sh install.sh install /path/to/routing-original.json`. Updates require the existing routing template and catalog.

Before updating or removing Manager, pause its CGI route and scheduled jobs. Back up Manager state, VPN profiles, Xray configuration and DAT files, lighttpd configuration and the wizard key directory `/opt/etc/xkeen-manager-https/` if present. Keep the backup private. Restore authenticated web access before running the wizard. When prompted during an interactive install or update, choose `n` if CGI is paused and run `sh install.sh https` separately afterwards. The optional wizard needs lighttpd with authentication; issuing certificates also requires the OpenSSL command-line tools. Use the same package version for removal. After enabling HTTPS, check the panel before using `sh install.sh https close-http` on a dedicated port.

Missing default DAT files are fetched over HTTPS from [pinned sources](defaults/sources.txt) and verified with SHA-256. To install offline, place the matching files under `defaults/` in the unpacked package. See [third-party terms](THIRD_PARTY_NOTICES.md).

Install and update check `geosite_v2fly.dat` and `geosite_xkm_v2fly-geosite.dat` in `/opt/etc/xray/dat`. The two required lists are `category-ads-all` and `category-ads-and-telemetry`. Unused `category-ads` and `category-ads-ir` entries can be removed. If neither source has both lists, the installer downloads [V2Fly GeoSite](https://github.com/v2fly/domain-list-community/releases/latest) using HTTPS, checks SHA-256 and validates the staged database against the running configuration and template with Xray. Back up any custom copy before replacing an incomplete `geosite_v2fly.dat`. Registration preserves the current ad-blocking setting. After the update, check the version in the footer, your VPN pair, routing and the two V2Fly system entries in Sources, then resume Manager jobs.

Install and update validate the live configuration and the routing template with Xray before writing. If a file cannot be installed or removed, the script attempts to restore affected files and reports the backup location if rollback is incomplete.

Removal keeps the live Xray configuration and DAT files in place. It keeps `99_xkm-category-tail.json` so active rules can still reach `xkm-category-block` on the next Xray start. User profiles, lists, and statistics stay in their original locations. The scripts do not restart XKeen. Disable only the manager's web route and scheduled jobs when removing it.

## VPN failover notifications

Open **VPN profiles → VPN failover → VPN failover notifications** over HTTPS. Save Telegram and SMTP separately and use **Send test message** for each channel. The SMTP interface is specific to the device. Leave it on automatic routing unless you need a particular connection. To route outgoing Telegram messages through the active VLESS Reality VPN, run `touch /opt/etc/xkeen-manager/telegram-via-vpn.enabled` via SSH. This mode requires a free loopback port 18082 and stops delivery if the VPN is unavailable. Remove the flag to restore ordinary routing.

## Verification

The offline suite covers fresh installation, upgrades from 1.6.17 with existing HTTPS and custom cron intervals, repeated runs, and rollback on CGI or crontab failure. See the [test instructions](INSTALL.md#локальные-проверки).

## Screenshots

The screenshots show an earlier version of the interface with demo data.

### VPN profiles

![VPN profiles with sample statuses, latency, and traffic statistics](docs/screenshots/en/vpn-profiles.png)

### Routing

![Routing editor with a saved profile, category assignments, and custom rules](docs/screenshots/en/routing.png)

### Sources

![DAT sources with category assignments and a sample custom list](docs/screenshots/en/sources.png)

## License

The source code and original materials in this release, including documentation, synthetic test data, screenshots, and the XKeen Manager icon, are available under the [MIT License](LICENSE). See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for the terms of third-party components and DAT databases, and the [provenance record](docs/licensing/PROVENANCE.md) for the origin of release materials.

Project idea: Relict. The code, interface, and icon were created with ChatGPT.
