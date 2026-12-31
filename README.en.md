# XKeen Manager v2.3.1

[Русский](README.md) · [Setup](#one-command-setup) · [Screenshots](#screenshots) · [Release 2.3.1](RELEASE_NOTES.md) · [Keenetic forum (Russian)](https://forum.keenetic.ru/topic/31891-xkeen-manager-%E2%80%94-%D1%86%D0%B5%D0%BD%D1%82%D1%80-%D1%83%D0%BF%D1%80%D0%B0%D0%B2%D0%BB%D0%B5%D0%BD%D0%B8%D1%8F-vpn-%D0%B8-%D0%BC%D0%B0%D1%80%D1%88%D1%80%D1%83%D1%82%D0%B8%D0%B7%D0%B0%D1%86%D0%B8%D0%B5%D0%B9-%D0%BD%D0%B0-keenetic-netcraze/) · [Changelog](CHANGELOG.md)

**Manage VPN connections and routing on Keenetic and Netcraze routers.** XKeen Manager runs on the router. Open the panel in a browser on your phone or computer to switch servers or route a single site without editing JSON by hand.

**Version 2.3.1 adds [Hysteria 2 support](docs/hysteria2.md).** You can use Hysteria 2 as your primary connection and keep VLESS as a backup, or swap their roles. Hysteria 2 requires UDP connectivity to the server and a compatible Xray build.

- **Connections.** Paste a `hysteria2://`, `hy2://` or `vless://` link or load Xray JSON. Test another profile while the current VPN stays connected.
- **Failover.** If the primary stops responding, the manager checks the backup and switches to it if available. Enable automatic return to switch back once the primary is stable.
- **Routing.** Choose which sites go through the VPN, connect directly or get blocked. Save different rule sets as routing profiles.
- **Protection.** [KillSwitch](docs/killswitch.md) prevents selected traffic from going directly to the internet if the VPN drops. You can also block ads and trackers in Routing.
- **Traffic and outages.** Compare data usage by profile. See how long the primary was unreachable and how long the router stayed on backup.
- **Notifications and migration.** Get switch alerts via Telegram or email. Transfer profiles, rules and traffic history to another router over HTTPS.

![XKeen Manager 2.3.1 with an active Hysteria 2 connection, VLESS backup and seven days of traffic](docs/screenshots/en/vpn-profiles.png)

The panel supports English and Russian. Your browser remembers your choice.

## One-command setup

Install Entware and XKeen with the Xray core first. A fresh XKeen install with both stock configuration templates also works. [Back up the router and XKeen](INSTALL.md#перед-запуском), check the available space on `/opt` and open an interactive Entware SSH session as `root`. To upgrade from 1.7.2, open **Panel settings → Check for updates** and confirm the update. To install or upgrade over SSH, run the entire command below. It checks the SHA-256 digest of the setup script, which then verifies the 2.3.1 archive.

```sh
sh -c 'set -eu;umask 077;export PATH=/opt/bin:/opt/sbin:$PATH;f=$(mktemp /opt/tmp/xkm.XXXXXX);trap "rm -f \"$f\"" EXIT;u=https://github.com/iRelict/XKeen-Manager/releases/download/v2.3.1/xkeen-manager-v2.3.1-setup.sh;if command -v curl >/dev/null;then curl -q -fSL --max-time 120 --proto =https --proto-redir =https -o "$f" "$u";else wget -O "$f" "$u";fi;echo "dcaa652497efa4ed31a44a0b4b4a2117f2a8e14a19d025c504120a64b46dd73c  $f"|sha256sum -c - && sh "$f"'
```

- **First install.** Enter the router's LAN IPv4 address, choose an available HTTPS port (default `8443`) and set a password for the panel's `admin` account. Open the URL printed by the wizard. [Verify the certificate fingerprint](HTTPS.md) before signing in.
- **First connection.** If the wizard prints a first-run link, open it, select a saved profile or paste a `vless://`, `hysteria2://` or `hy2://` link or load a single VLESS or Hysteria 2 outbound in Xray JSON. Choose a routing mode and run the connection test to start XKeen.
- **Upgrade.** Run the same command, type **1** and press Enter. Pressing Enter alone exits. Refresh with **Ctrl+F5** and check the version in the footer, VPN profiles and routes. The wizard preserves existing HTTPS credentials and custom cron intervals.
- **Manual download.** Verify the release archive with `sha256sum -c xkeen-manager-v2.3.1.tar.gz.sha256` and extract it to an empty directory. Run `sh install.sh auto` there for the same wizard. See [manual setup](#install-update-and-remove) for existing web servers.

## Routing and profiles

Hysteria 2 requires UDP and a compatible Xray build. TLS and Salamander are supported. Drag profiles to reorder them. The ⓘ button shows the schedule. When enabled, automatic checks test the stability of every profile hourly by default. Adding a profile in the panel, **Check all** and **Check** → **Check stability** use the same test. Nine HTTPS requests use about 1.6 MiB per profile before retries. Test results never prevent manual connections. After changing a bridge, select **Reconnect** in the active profile row. This briefly interrupts connectivity, restarts Xray with the same profile and checks the live connection. Select **Cancel** while connecting to restore the previous profile or return to VPN off. Once the same profile has restarted, cancelling stops its connection check. See **History** for results. Failover uses separate short checks.

Open **VPN failover → VPN outage log** to filter events and see the time spent on backup. An older entry without a return time confirms the switch only.

After three unsuccessful checks, Manager tests the backup before restarting the primary. Switching profiles restarts Xray once. With automatic return enabled, six consecutive successful checks two minutes apart bring the primary back.

| Mode | Through the VPN | Direct |
| --- | --- | --- |
| Selective | Selected categories, domains and IPs | Other traffic by default |
| All foreign traffic | Foreign traffic by default | Russian IPs and local networks |

Save routing profiles to switch between rule sets. Applying changes and updating a saved profile are separate actions. Manager preserves the `xkeen_full` policy. On first setup, selective mode enables available Re:filter categories. You can disable individual lists without losing entries, add exceptions and block ads and trackers.

- **VPN and traffic.** Test a backup while the active VPN stays connected. Compare weekly and monthly totals in Statistics, inspect individual days, or view the last 7 or 30 days per profile.
- **[Failover](INSTALL.md#резервирование-vpn).** After three consecutive failures, Manager tests the backup before switching. Optional automatic return requires six successful primary checks in a row at two-minute intervals. Selecting the backup manually keeps it active. Failover alone does not guarantee that traffic is blocked if Xray stops.
- **GeoSite and GeoIP.** Add a DAT file from disk, the repository catalog or an HTTPS URL with an optional SHA-256 digest. Search by name or country code and hide country entries to find services. Category colors follow Xray rule order and the default route.
- **Panel settings.** View the certificate and session log. When opened, the panel checks for stable releases once a day and shows release notes. Installation requires clicking “Install update” and confirming. Use “Check for updates” to check immediately. Find release candidates on [GitHub](https://github.com/iRelict/XKeen-Manager/releases).

## Export and import settings

Over HTTPS, open **Panel settings → Export settings**. **The JSON contains plaintext VPN credentials and recipient addresses.** Store it privately. The backup includes VPN traffic history and KillSwitch mode. Keep separate copies of Xray files, DAT databases, certificates and notification secrets.

Install the required databases and categories on the destination router. Choose **Import settings**, select the JSON and the sections to transfer, then click **Start import**. Matching VPN IDs and configurations restore missing names and comments. Existing routing profiles and lists are skipped. Traffic history and KillSwitch mode are optional. Changing KillSwitch requires confirmation. Changes are saved individually. Check the report before refreshing. Live rules are saved as a separate profile. Import leaves the active VPN and routing unchanged. Replacing failover and auto-check settings is optional. Review notification drafts, re-enter secrets and test both channels.

## Requirements for manual installation

- A working Entware installation, existing `/opt/sbin/xkeen` and `/opt/sbin/xray`, a supported `/opt/etc/xray/configs/05_routing.json`, and the DAT files referenced by the routing rules and template in `/opt/etc/xray/dat`.
- Administrator access to Entware and enough space under `/opt` for the installed files, temporary files, and backup copies. Install and update require `sh`, `jq`, `flock`, and standard filesystem utilities. Removal uses `sh`, `flock`, and filesystem utilities.
- The running manager also uses `awk`, `timeout`, `sha256sum`, `md5sum`, `base64`, `readlink -f`, and `date -r`. VPN checks require `curl` with SOCKS5 support, `netstat`, and free loopback ports `18081` and `18089` for separate checks. Remote DAT downloads use HTTPS and require `curl` with working certificate validation. Downloads by URL also use `nslookup`.
- An authenticated lighttpd/CGI route for `/opt/share/www/xkeen-manager/`. CGI expects the authenticated user `admin` and compares the HTTP `Host` header with `XKM_ALLOWED_HOST` set by lighttpd for that route. Include a non-default port in the configured address. The CGI process needs access to manager state and XKeen configuration. Traffic statistics use the local Xray API at `127.0.0.1:10085`. Set up the web server and scheduled jobs separately.

## Install, update, and remove

Keep `install.sh`, `uninstall.sh`, `install.manifest`, `defaults/`, `opt/` and `tools/` together. For a first install, use a complete routing template from this device. If the live routing has already been filtered, pass a full backup with `sh install.sh install /path/to/routing-original.json`. Updates require the existing routing template and catalog.

Before updating or removing Manager, pause its CGI route and scheduled jobs. Back up Manager state, VPN profiles, Xray configuration and DAT files, lighttpd configuration and the wizard key directory `/opt/etc/xkeen-manager-https/` if present. Keep the backup private. Restore authenticated web access before running the wizard. When prompted during an interactive install or update, choose `n` if CGI is paused and run `sh install.sh https` separately afterwards. The optional wizard needs lighttpd with authentication; issuing certificates also requires the OpenSSL command-line tools. Use the same package version for removal. After enabling HTTPS, check the panel before using `sh install.sh https close-http` on a dedicated port.

Missing default DAT files are fetched over HTTPS from [pinned sources](defaults/sources.txt) and verified with SHA-256. To install offline, place the matching files under `defaults/` in the unpacked package. See [third-party terms](THIRD_PARTY_NOTICES.md).

Manager checks four ad lists in `geosite_v2fly.dat` or `geosite_xkm_v2fly-geosite.dat` with Xray. These are `category-ads`, `category-ads-all`, `category-ads-and-telemetry` and `category-ads-ir`. All six default databases are listed in [sources.txt](defaults/sources.txt). Setup no longer downloads Loyalsoldier. Existing data and saved routes stay in place. To switch an existing ad filter to V2Fly, turn ad blocking off and back on, then apply once. Update any saved routing profiles you want to migrate. Keep databases referenced by custom rules.

Install and update validate the live configuration and the routing template with Xray before writing. If a file cannot be installed or removed, the script attempts to restore affected files and reports the backup location if rollback is incomplete.

Removal keeps the live Xray configuration and DAT files in place. It keeps `99_xkm-category-tail.json` so active rules can still reach `xkm-category-block` on the next Xray start. User profiles, lists, and statistics stay in their original locations. When enabling traffic statistics for the first time, the installer may restart XKeen briefly. Disable only the manager's web route and scheduled jobs when removing it.

## VPN failover notifications

Open **VPN profiles → Notifications** over HTTPS. Choose a device name to identify this router. Save Telegram and SMTP separately and use **Send test message** for each channel. The SMTP interface is specific to the device. Leave it on automatic routing unless you need a particular connection. To route outgoing Telegram messages through the active VLESS Reality VPN, run `touch /opt/etc/xkeen-manager/telegram-via-vpn.enabled` via SSH. This mode requires a free loopback port 18082 and stops delivery if the VPN is unavailable. Remove the flag to restore ordinary routing.

## Verification

Tested on Keenetic Giga KN-1011 and Netcraze NC-1012. Other models have limited coverage. [Report an issue](https://github.com/iRelict/XKeen-Manager/issues) without posting credentials or exported files.

The offline suite covers fresh installation, upgrades from 1.6.17 with existing HTTPS and custom cron intervals, repeated runs, and rollback on CGI or crontab failure. See the [test instructions](INSTALL.md#локальные-проверки).

## Screenshots

Expand a section to see version 2.3.1 with sample data.

<details>
<summary><strong>Hysteria 2 and VLESS · adding a profile</strong></summary>

Open **VPN profiles → Add profile** and choose an import method.

<img src="docs/screenshots/en/vpn-add.png" width="500" alt="Import a VLESS, hysteria2 or hy2 link">

<img src="docs/screenshots/en/vpn-json.png" width="600" alt="Upload a file, format Xray JSON or check its structure">

</details>

<details>
<summary><strong>Failover · automatic checks and outage log</strong></summary>

In this example, the primary uses Hysteria 2 and the backup uses VLESS. If you select the backup manually, it stays active.

| Primary and backup | Check schedule |
| --- | --- |
| ![Backup selection and automatic return](docs/screenshots/en/vpn-failover.png) | ![When the manager checks profiles, the backup and the primary](docs/screenshots/en/vpn-checks.png) |

**Why did the router stay on backup longer than the outage lasted?** The primary responded 3 minutes after the outage began. The manager waited for six consecutive successful checks before switching back. The router spent 12 minutes and 5 seconds on backup.

<img src="docs/screenshots/en/vpn-log.png" width="430" alt="Outage log with event filter, switch, first response and return times">

</details>

<details>
<summary><strong>Routing · ad blocking, GeoSite and GeoIP</strong></summary>

![Saved routing profile, routing modes and ad blocking count](docs/screenshots/en/routing.png)

![Routes for GeoSite domains and GeoIP networks](docs/screenshots/en/routing-categories.png)

**Sources.** Green means VPN, blue means direct, red means blocked and grey means disabled. A yellow diamond marks a system category.

![Installed databases and active category routes](docs/screenshots/en/sources.png)

Install a database from the catalog, [a local file](docs/screenshots/en/sources-file.png) or [an HTTPS URL](docs/screenshots/en/sources-url.png).

![V2Fly and Loyalsoldier database catalog](docs/screenshots/en/sources-repository.png)

![GeoIP category search with countries hidden](docs/screenshots/en/sources-category.png)

</details>

<details>
<summary><strong>Panel settings · migration, Telegram and email</strong></summary>

The device name identifies the router in the panel and in notifications.

<img src="docs/screenshots/en/panel-settings.png" width="420" alt="Device name, version and settings transfer">

| Telegram | Email (SMTP) |
| --- | --- |
| ![Telegram bot and chat selection](docs/screenshots/en/notifications-telegram.png) | ![SMTP settings, network interface and STARTTLS](docs/screenshots/en/notifications-smtp.png) |

</details>

## License

The source code and original materials in this release, including documentation, synthetic test data, screenshots, and the XKeen Manager icon, are available under the [MIT License](LICENSE). See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for the terms of third-party components and DAT databases, and the [provenance record](docs/licensing/PROVENANCE.md) for the origin of release materials.

Relict conceived the project. ChatGPT and Codex assisted with development.
