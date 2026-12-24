# XKeen Manager v1.6.17

[Русский README](README.md) · [Detailed guide in Russian](INSTALL.md) · [Changelog](CHANGELOG.md) · [Screenshots](#screenshots) · [MIT license](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.md)

XKeen Manager is a local web interface for an existing XKeen and Xray setup on Keenetic and Netcraze devices with Entware. The interface uses lighttpd and CGI. You can switch between Russian and English, and the browser remembers your choice.

## HTTPS for notifications

The interactive installer offers HTTPS setup after installation or update. For an existing authenticated lighttpd panel, run `sh install.sh https` in the extracted package. [Illustrated guide in Russian](HTTPS.md) · [Windows trust helper](Trust-XKeen.ps1).

## Features

- **VPN profiles.** Create and edit profiles, switch VPN connections manually, check availability, and view traffic statistics. [VPN failover](INSTALL.md#резервирование-vpn) switches to a verified backup after three consecutive failures.
- **Routing.** Use `selective` or `foreign` mode, save routing profiles, and apply draft settings separately from updating a saved profile. Assign categories to VPN, direct, block, or disabled. In `foreign` mode, selective VPN assignments are kept for when you return to `selective`.
- **Custom rules.** Route domains and IPs via VPN, route them directly, or block them. Import and list selection are available for all six fields. Optional ad and tracker blocking uses available DAT categories and the Xray `blackhole` outbound. The routing editor shows the live `private` and `ru` exceptions next to the sources.
- **DAT sources.** View descriptions and repository links, browse categories, search by country code or name, and validate or update databases. Databases can be removed when nothing depends on them.

## Requirements

- A working Entware installation, existing `/opt/sbin/xkeen` and `/opt/sbin/xray`, a supported `/opt/etc/xray/configs/05_routing.json`, and the DAT files referenced by the routing rules and template in `/opt/etc/xray/dat`.
- Administrator access to Entware and enough space under `/opt` for the installed files, temporary files, and backup copies. Install and update require `sh`, `jq`, `flock`, and standard filesystem utilities. Removal uses `sh`, `flock`, and filesystem utilities.
- The running manager also uses `awk`, `timeout`, `sha256sum`, `md5sum`, `base64`, `readlink -f`, and `date -r`. VPN checks require `curl` with SOCKS5 support, `netstat`, and an available loopback port `18081`. Remote DAT downloads use HTTPS and require `curl` with working certificate validation. Downloads by URL also use `nslookup`.
- An authenticated lighttpd/CGI route for `/opt/share/www/xkeen-manager/`. CGI expects the authenticated user `admin` and compares the HTTP `Host` header with `XKM_ALLOWED_HOST` set by lighttpd for that route. Include a non-default port in the configured address. The CGI process needs access to manager state and XKeen configuration. Traffic statistics use the local Xray API at `127.0.0.1:10085`. Set up the web server and scheduled jobs separately.

## Install, update, and remove

Extract the package to a separate directory and keep `install.sh`, `uninstall.sh`, `install.manifest`, and `opt/` together. Run the commands as the Entware administrator. Before updating or removing the manager, back up its files and state and pause its CGI route and scheduled checks and statistics jobs.

| Operation | Command | Prerequisite or result |
| --- | --- | --- |
| Install on XKeen with Xray | `sh install.sh install` | Saves the supported live `05_routing.json` as the manager's template. If the file has already been filtered, pass a complete backup from the same device as an explicit path after `install`. |
| Update from v1.4.0 or reinstall after removal | `sh install.sh update` | Uses the existing template and category catalog and keeps user state. |
| Remove the manager | `sh uninstall.sh` | Run from the package for the installed version. Program files are archived under `/opt/var/backups/` and the script prints the location. |

Install and update check the four built-in V2Fly ad categories with Xray. A complete `geosite_v2fly.dat` or `geosite_xkm_v2fly-geosite.dat` works offline. Otherwise the installer fetches the [V2Fly GeoSite release](https://github.com/v2fly/domain-list-community/releases/latest) over HTTPS, verifies SHA-256 and validates the staged database against Xray before installing `geosite_v2fly.dat`. Back up any custom copy before replacing an incomplete file. The source and four system categories are protected against deletion even when ad blocking is off. Existing blocking preferences are preserved.

Install and update validate the live configuration and the routing template with Xray before writing. If a file cannot be installed or removed, the script attempts to restore affected files and reports the backup location if rollback is incomplete.

Removal keeps the live Xray configuration and DAT files in place. It keeps `99_xkm-category-tail.json` so active rules can still reach `xkm-category-block` on the next Xray start. User profiles, lists, and statistics stay in their original locations. The scripts do not restart XKeen. Disable only the manager's web route and scheduled jobs when removing it.

## Verification

This candidate is based on r14, which was tested on NC‑1012 hardware. Earlier builds in the series were tested on KN‑1011 hardware. The [local tests](tests/fixtures/routing-v140/README.md) use synthetic fixtures for both models. See the [installation guide](INSTALL.md) and [release candidate notes](RELEASE_NOTES.md).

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
