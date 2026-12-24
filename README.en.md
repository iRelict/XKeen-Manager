# XKeen Manager v1.6.17

[Русский README](README.md) · [Detailed guide in Russian](INSTALL.md) · [Changelog](CHANGELOG.md) · [Screenshots](#screenshots) · [MIT license](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.md)

XKeen Manager is a local web interface for an existing XKeen and Xray setup on Keenetic and Netcraze devices with Entware. The interface uses lighttpd and CGI. You can switch between Russian and English, and the browser remembers your choice.

## Quick start

Download **`xkeen-manager-v1.6.17.tar.gz`** and the matching `.sha256` file. Verify the archive with `sha256sum -c xkeen-manager-v1.6.17.tar.gz.sha256`. Back up your configuration and follow the [installation checklist](INSTALL.md#перед-запуском). Run one command from the extracted directory:

| Task | Command |
| --- | --- |
| First install on a working XKeen and Xray system | `sh install.sh install` |
| Update an existing installation, including 1.6.16, or reinstall with retained state | `sh install.sh update` |
| Configure HTTPS for an installed panel | `sh install.sh https` |
| Remove program files and retain user data | `sh uninstall.sh` |

### What's new in 1.6.17

- **V2Fly GeoSite.** The installer verifies all four system categories using Xray and registers only missing entries. A complete database works offline. The source and system categories are protected against removal even when blocking is off. See the [backup and download requirements](#install-update-and-remove) before replacing an incomplete database.
- **HTTPS for Telegram and email.** Use `sh install.sh https check` to verify existing TLS without replacing manually configured certificates. You can retire HTTP after verifying your login over HTTPS. [Illustrated guide in Russian](HTTPS.md) · [Windows helper](Trust-XKeen.ps1).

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

Keep `install.sh`, `uninstall.sh`, `install.manifest`, `opt/` and `tools/` together. For a first install, use a complete routing template from this device. If the live routing has already been filtered, pass a full backup with `sh install.sh install /path/to/routing-original.json`. Updates require the existing routing template and catalog.

Before updating or removing Manager, pause its CGI route and scheduled jobs. Back up Manager state, VPN profiles, Xray configuration and DAT files, lighttpd configuration and the wizard key directory `/opt/etc/xkeen-manager-https/` if present. Keep the backup private. Restore authenticated web access before running the wizard. When prompted during an interactive install or update, choose `n` if CGI is paused and run `sh install.sh https` separately afterwards. The optional wizard needs lighttpd with authentication; issuing certificates also requires the OpenSSL command-line tools. Use the same package version for removal. After enabling HTTPS, check the panel before using `sh install.sh https close-http` on a dedicated port.

Install and update check `geosite_v2fly.dat` and `geosite_xkm_v2fly-geosite.dat` in `/opt/etc/xray/dat`. The four required lists are `category-ads`, `category-ads-all`, `category-ads-and-telemetry`, `category-ads-ir`. If neither source has all four lists, the installer downloads [V2Fly GeoSite](https://github.com/v2fly/domain-list-community/releases/latest) using HTTPS, checks SHA-256 and validates the staged database against the running configuration and template with Xray. Back up any custom copy before replacing an incomplete `geosite_v2fly.dat`. Registration preserves the current ad-blocking setting. After the update, check the version in the header, your VPN pair, routing and the four system entries in Sources, then resume Manager jobs.

Install and update validate the live configuration and the routing template with Xray before writing. If a file cannot be installed or removed, the script attempts to restore affected files and reports the backup location if rollback is incomplete.

Removal keeps the live Xray configuration and DAT files in place. It keeps `99_xkm-category-tail.json` so active rules can still reach `xkm-category-block` on the next Xray start. User profiles, lists, and statistics stay in their original locations. The scripts do not restart XKeen. Disable only the manager's web route and scheduled jobs when removing it.

## VPN failover notifications

Open **VPN profiles → VPN failover → VPN failover notifications** over HTTPS. Save Telegram and SMTP separately and use **Send test message** for each channel. The SMTP interface is specific to the device. Leave it on automatic routing unless you need a particular connection. To route outgoing Telegram messages through the active VLESS Reality VPN, run `touch /opt/etc/xkeen-manager/telegram-via-vpn.enabled` via SSH. This mode requires a free loopback port 18082 and stops delivery if the VPN is unavailable. Remove the flag to restore ordinary routing.

## Verification

On NC‑1012 hardware we checked the update from 1.6.16, protection of all four V2Fly categories and detection of a manually secured HTTPS panel. Both Telegram and SMTP test messages arrived. KN‑1011 hardware testing covered earlier versions. See the [local test instructions](INSTALL.md#локальные-проверки) and [release notes](RELEASE_NOTES.md).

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
