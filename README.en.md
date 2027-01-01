# XKeen Manager

[Русский](README.md) · [Setup](#one-command-setup) · [VPN failover](#vpn-failover) · [Event log](#event-log) · [VPN checks](#vpn-status-and-checks) · [Screenshots](#screenshots) · [Release 2.4.3](RELEASE_NOTES.md#xkeen-manager-243) · [Keenetic forum (Russian)](https://forum.keenetic.ru/topic/31891-xkeen-manager-%E2%80%94-%D1%86%D0%B5%D0%BD%D1%82%D1%80-%D1%83%D0%BF%D1%80%D0%B0%D0%B2%D0%BB%D0%B5%D0%BD%D0%B8%D1%8F-vpn-%D0%B8-%D0%BC%D0%B0%D1%80%D1%88%D1%80%D1%83%D1%82%D0%B8%D0%B7%D0%B0%D1%86%D0%B8%D0%B5%D0%B9-%D0%BD%D0%B0-keenetic-netcraze/) · [Changelog](CHANGELOG.md)

**Manage VPN connections and routing on Keenetic and Netcraze routers.** XKeen Manager runs on the router. Open the panel in a browser on your phone or computer to switch servers or route a single site without editing JSON by hand.

> **[XKeen Manager 2.4.3](https://github.com/iRelict/XKeen-Manager/releases/tag/v2.4.3)** · Choose a time zone for Telegram and email alerts. Switches, recoveries and test messages now show the date, time and UTC offset you select.

- **Connections.** Paste a `hysteria2://`, `hy2://` or `vless://` link or load Xray JSON. Test another profile while the current VPN stays connected.
- **[VPN failover](#vpn-failover).** Choose a backup or let Manager find a reachable VPN with the lowest recent latency. If a temporary backup fails, Manager keeps looking.
- **Routing.** Choose which sites go through the VPN, connect directly or get blocked. Save different rule sets as routing profiles.
- **Protection.** [KillSwitch](docs/killswitch.md) prevents selected traffic from going directly to the internet if the VPN drops. You can also block ads and trackers in Routing.
- **[Event log](#event-log) and traffic.** Follow the full sequence of switches in one timeline and compare data usage by profile in Statistics.
- **Notifications and migration.** Get switch alerts via Telegram or email. Transfer profiles, rules and traffic history to another router over HTTPS.

![XKeen Manager with four VPN profiles, the Helsinki connection timer, a latency graph and seven days of traffic](docs/screenshots/en/vpn-profiles.png)

The panel supports English and Russian. Your browser remembers your choice. [Hysteria 2](docs/hysteria2.md) requires UDP connectivity to the server and a compatible Xray build. Manager supports TLS and Salamander.

## One-command setup

**Before you install.** Install Entware and XKeen with the Xray core. A fresh XKeen installation with both stock configuration templates also works. [Back up the router and XKeen](INSTALL.md#перед-запуском) and check the available space on `/opt`.

**Update through the panel.** Open the panel over HTTPS, choose **Panel settings → Check for updates** and confirm the upgrade to 2.4.3. Keep the tab open. When the page reloads, you’ll see “XKeen Manager was successfully updated to version 2.4.3.” Click **OK** to dismiss the message. It won’t appear again on subsequent reloads.

**Install or upgrade over SSH.** Paste the entire command into an interactive Entware SSH session as `root`. The command verifies the setup script’s SHA-256 digest. The script then verifies the 2.4.3 archive.

```sh
sh -c 'set -eu;umask 077;export PATH=/opt/bin:/opt/sbin:$PATH;f=$(mktemp /opt/tmp/xkm.XXXXXX);trap "rm -f \"$f\"" EXIT;u=https://github.com/iRelict/XKeen-Manager/releases/download/v2.4.3/xkeen-manager-v2.4.3-setup.sh;if command -v curl >/dev/null;then curl -q -fSL --max-time 120 --proto =https --proto-redir =https -o "$f" "$u";else wget -O "$f" "$u";fi;echo "44f39d7f6a03b8cb11fe94ea8e6390c04cc72dd56ea9ee0822f4575c1e275af2  $f"|sha256sum -c - && sh "$f"'
```

- **First install.** Enter the router's LAN IPv4 address, choose an available HTTPS port (default `8443`) and set a password for the panel's `admin` account. Open the URL printed by the wizard. [Verify the certificate fingerprint](HTTPS.md) before signing in.
- **First connection.** If the wizard prints a first-run link, open it, select a saved profile or paste a `vless://`, `hysteria2://` or `hy2://` link or load a single VLESS or Hysteria 2 outbound in Xray JSON. Choose a routing mode and run the connection test to start XKeen.
- **Upgrade over SSH.** Type **1** in the wizard and press Enter. Pressing Enter alone exits. Reload the page and check for version 2.4.3 in the footer. Verify your active VPN and routes. The wizard preserves HTTPS credentials and custom cron intervals.
- **Manual download.** Verify the release archive with `sha256sum -c xkeen-manager-v2.4.3.tar.gz.sha256` and extract it to an empty directory. Run `sh install.sh auto` there for the same wizard. See [manual setup](#install-update-and-remove) for existing web servers.

**Panel updates.** During packaging and installation, Manager adds the first 16 characters of each file’s SHA-256 hash to the script and stylesheet URLs for the panel and the first-run wizard. A normal page reload picks up changed files even when the version number stays the same.

## VPN failover

Open **VPN profiles → VPN failover**, select the primary profile and choose what happens after three consecutive failed checks.

| Backup selection | Which profiles Manager checks |
| --- | --- |
| **Only the selected backup VPN** | Only the backup you picked. If it is unavailable, no other profile takes over. |
| **Selected backup first, then lowest-latency VPN** | The selected backup takes priority even if another VPN has lower latency. If it fails to respond, Manager checks the remaining profiles. |
| **Available VPN with the lowest latency** | Manager starts with the other profiles in latency order. You do not need to designate a backup. |

**How the search works.** Manager starts with reachable VPNs in order of increasing latency, using measurements from the last 90 minutes. Profiles without recent measurements come next, followed by those that recently failed. Manager checks each candidate again in order and connects to the first one that responds. If that temporary backup also fails, the search repeats. A lower latency reading elsewhere does not displace a working backup.

**Applying your choice.** Turn on **Switch to backup on failure**. Enabling failover or clicking **Save and connect primary VPN** moves the primary to the top of the list and the selected backup to second place. If the primary is already active, it stays connected. Otherwise, Manager connects to it.

**Auto-return to primary VPN** applies after an automatic switch. While the backup works, Manager waits for six successful primary checks in a row, two minutes apart. If the backup also fails, one successful primary check is enough to switch back. A backup you select manually stays active.

If no eligible VPN responds, Manager tests direct internet access over HTTPS. If those requests also fail or there is no default route, Manager defers the Xray restart until the next check. If Xray has already stopped, connect to a VPN manually.

## Event log

Open **VPN failover → Event log → All VPNs**. One timeline shows failures, profile switches, manual connections and disconnections, Xray restarts and returns to the primary VPN. The summary counts failures, switches and automatic returns for the selected period.

Select **Oldest first** to follow the sequence of switches. This example matches the [event log screenshot](docs/screenshots/en/vpn-log.png).

| Local time | What happened |
| --- | --- |
| 18:00:00 | Helsinki, the primary VPN, stopped responding. |
| 18:00:20 | Helsinki → Berlin. The selected backup took over. |
| 18:04:10 | Berlin → Vienna. When Berlin failed, Manager found a temporary backup. |
| 18:07:30 | Vienna → Prague. After another failure, a second temporary backup took over. |
| 18:20:20 | Prague → Helsinki. Manager returned to the primary VPN. |

The first switch took **20 seconds**. The **Across all backups** figure is **20 minutes**, from the switch to Berlin until the return to Helsinki. This includes outages on the backups and the wait for the primary VPN to stabilize. Expand an entry to see the timestamp and profiles involved. Older entries may lack some details.

- **Period.** Pick a preset or choose **Custom date and time**. The **Through** field includes the entire minute. Leave it blank to include new events each time you refresh. The browser remembers the period for this panel address.
- **Single profile.** Select a VPN instead of **All VPNs** for its outage summary and event type filter. The timeline uses each event’s timestamp. The profile report uses the start time of each outage. Opening **History → Outages and recovery** from a profile shows only that VPN.

## VPN status and checks

The main card shows **Time since last connection** in hours, minutes and seconds, starting with the first successful check of the live connection. The timer starts over when connectivity returns after a failure. Latency appears above the graph. Open **Panel settings** to see Xray uptime.

**Stability tests** run without switching the active VPN. When enabled, automatic checks run hourly by default. Adding a profile or clicking **Check all** runs the same test. For a single VPN, select **••• → Check → Check stability**.

Each of the three rounds requests a short response from Google, downloads 512 KiB from Cloudflare and opens a new connection to GitHub. Nine requests use about 1.6 MiB per profile before retries. Manual tests take priority after the current round. Once the manual test finishes, the scheduled checks resume without retesting that profile.

**What “9 of 9” means.** All requests succeeded during the test. This does not guarantee streaming speed on a service such as YouTube. Failover uses separate short checks. A newer failed check marks the profile as **Unreachable** even after a perfect test. You can still connect manually.

## Routing and profiles

- **Profiles.** Drag profiles to reorder them. The ⓘ button shows the check schedule.
- **Reconnect.** After changing a bridge, select **Reconnect** in the active profile row. This briefly interrupts connectivity, restarts Xray with the same profile and checks the live connection.
- **Cancel.** Select **Cancel** while connecting to restore the previous profile or return to VPN off. Once the same profile has restarted, cancelling stops its connection check.

| Mode | Through the VPN | Direct |
| --- | --- | --- |
| Selective | Selected categories, domains and IPs | Other traffic by default |
| All foreign traffic | Foreign traffic by default | Russian IPs and local networks |

Save routing profiles to switch between rule sets. Applying changes and updating a saved profile are separate actions. Manager preserves the `xkeen_full` policy. On first setup, selective mode enables available Re:filter categories. You can disable individual lists without losing entries, add exceptions and block ads and trackers.

- **VPN traffic.** Compare weekly and monthly totals in Statistics, inspect individual days, or view the last 7 or 30 days per profile.
- **Saving changes.** In VPN failover, Telegram and SMTP settings, the save button stays gray until you change a value. It turns gray again when you save successfully or restore the original values.
- **GeoSite and GeoIP.** Add a DAT file from disk, the repository catalog or an HTTPS URL with an optional SHA-256 digest. Search by name or country code and hide country entries to find services. Category colors follow Xray rule order and the default route.
- **Panel settings.** View the certificate and session log. When opened, the panel checks for stable releases once a day and shows release notes. Installation requires clicking “Install update” and confirming. Use “Check for updates” to check immediately. Starting with 2.4.1, the panel shows when the installer is waiting. If the manager stays busy for two minutes, the installer leaves the current files intact. Try again once the other operation finishes. Find release candidates on [GitHub](https://github.com/iRelict/XKeen-Manager/releases).

## Export and import settings

Over HTTPS, open **Panel settings → Export settings**. **The JSON contains plaintext VPN credentials and recipient addresses.** Store it privately. The backup includes VPN traffic history and KillSwitch mode. Keep separate copies of Xray files, DAT databases, certificates and notification secrets.

Install the required databases and categories on the destination router. Choose **Import settings**, select the JSON and the sections to transfer, then click **Start import**. Matching VPN IDs and configurations restore missing names and comments. Existing routing profiles and lists are skipped. Traffic history and KillSwitch mode are optional. Changing KillSwitch requires confirmation. Changes are saved individually. Check the report before refreshing. Live rules are saved as a separate profile. Import leaves the active VPN and routing unchanged. Replacing failover and auto-check settings is optional. Review notification drafts, re-enter secrets and test both channels.

## Requirements for manual installation

- A working Entware installation, existing `/opt/sbin/xkeen` and `/opt/sbin/xray`, a supported `/opt/etc/xray/configs/05_routing.json`, and the DAT files referenced by the routing rules and template in `/opt/etc/xray/dat`.
- Administrator access to Entware and enough space under `/opt` for the installed files, temporary files, and backup copies. Install and update require `sh`, `jq`, `flock`, `awk`, `sha256sum`, and standard filesystem utilities. Removal uses `sh`, `flock`, and filesystem utilities.
- The running manager also uses `awk`, `timeout`, `sha256sum`, `md5sum`, `base64`, `readlink -f`, and `date -r`. VPN checks require `curl` with SOCKS5 support, `netstat`, and free loopback ports `18081` and `18089` for separate checks. Remote DAT downloads use HTTPS and require `curl` with working certificate validation. Downloads by URL also use `nslookup`.
- An authenticated lighttpd/CGI route for `/opt/share/www/xkeen-manager/`. CGI expects the authenticated user `admin` and compares the HTTP `Host` header with `XKM_ALLOWED_HOST` set by lighttpd for that route. Include a non-default port in the configured address. The CGI process needs access to manager state and XKeen configuration. Traffic statistics use the local Xray API at `127.0.0.1:10085`. Set up the web server and scheduled jobs separately.

## Install, update, and remove

Keep `install.sh`, `uninstall.sh`, `install.manifest`, `defaults/`, `opt/` and `tools/` together. For a first install, use a complete routing template from this device. If the live routing has already been filtered, pass a full backup with `sh install.sh install /path/to/routing-original.json`. Updates require the existing routing template and catalog.

Before updating or removing Manager, pause its CGI route and scheduled jobs. Back up Manager state, VPN profiles, Xray configuration and DAT files, lighttpd configuration and the wizard key directory `/opt/etc/xkeen-manager-https/` if present. Keep the backup private. Restore authenticated web access before running the wizard. When prompted during an interactive install or update, choose `n` if CGI is paused and run `sh install.sh https` separately afterwards. The optional wizard needs lighttpd with authentication. Issuing certificates also requires the OpenSSL command-line tools. Use the same package version for removal. After enabling HTTPS, check the panel before using `sh install.sh https close-http` on a dedicated port.

Missing default DAT files are fetched over HTTPS from [pinned sources](defaults/sources.txt) and verified with SHA-256. To install offline, place the matching files under `defaults/` in the unpacked package. See [third-party terms](THIRD_PARTY_NOTICES.md).

Manager checks four ad lists in `geosite_v2fly.dat` or `geosite_xkm_v2fly-geosite.dat` with Xray. These are `category-ads`, `category-ads-all`, `category-ads-and-telemetry` and `category-ads-ir`. All six default databases are listed in [sources.txt](defaults/sources.txt). Setup no longer downloads Loyalsoldier. Existing data and saved routes stay in place. To switch an existing ad filter to V2Fly, turn ad blocking off and back on, then apply once. Update any saved routing profiles you want to migrate. Keep databases referenced by custom rules.

Install and update validate the live configuration and the routing template with Xray before writing. If a file cannot be installed or removed, the script attempts to restore affected files and reports the backup location if rollback is incomplete.

Removal keeps the live Xray configuration and DAT files in place. It keeps `99_xkm-category-tail.json` so active rules can still reach `xkm-category-block` on the next Xray start. User profiles, lists, and statistics stay in their original locations. When enabling traffic statistics for the first time, the installer may restart XKeen briefly. Disable only the manager's web route and scheduled jobs when removing it.

## VPN failover notifications

Open **VPN profiles → Notifications** over HTTPS. Give each router a distinct device name. Save the shared time zone, then configure Telegram and SMTP separately. The save button turns gray when there are no pending changes. Use **Send test message** to verify each saved channel. Automatic switches between backups also trigger notifications. The SMTP interface is specific to the device. Leave it on automatic routing unless you need a particular connection.

To send Telegram messages through the active VLESS or Hysteria 2 profile, run `touch /opt/etc/xkeen-manager/telegram-via-vpn.enabled` via SSH. This mode requires a single `vless-reality` outbound without proxy chaining and a free loopback port 18082. If the VPN is unavailable, delivery fails without falling back to a direct connection. Remove the flag to restore ordinary routing.

## Verification

Tested on Keenetic Giga KN-1011 and Netcraze NC-1012. Other models have limited coverage. [Report an issue](https://github.com/iRelict/XKeen-Manager/issues) without posting credentials or exported files.

The offline suite covers fresh installation, upgrades from 1.6.17 with existing HTTPS and custom cron intervals, repeated runs, and rollback on CGI or crontab failure. See the [test instructions](INSTALL.md#локальные-проверки).

## Screenshots

Expand a section to see the panel with sample profiles, addresses and statistics.

<details>
<summary><strong>Confirmation after upgrading from 2.4.1 to 2.4.2</strong></summary>

<img src="docs/screenshots/en/update-success.png" width="488" alt="Successful update to XKeen Manager 2.4.2 with an OK button">

</details>

<details>
<summary><strong>Hysteria 2 and VLESS · adding a profile</strong></summary>

Open **VPN profiles → Add profile** and choose an import method.

<img src="docs/screenshots/en/vpn-add.png" width="500" alt="Import a VLESS, hysteria2 or hy2 link">

<img src="docs/screenshots/en/vpn-json.png" width="600" alt="Upload a file, format Xray JSON or check its structure">

</details>

<details>
<summary><strong>VPN failover · event log and stability tests</strong></summary>

Manager switched to the selected backup, Berlin, then to Vienna and Prague in turn. The [event log](#event-log) shows all four switches, including the return to Helsinki.

| Backup selection and automatic return | Event log · All VPNs |
| --- | --- |
| ![Try Berlin first, then the available VPN with the lowest latency](docs/screenshots/en/vpn-failover.png) | ![Three failures, four switches and a return to Helsinki after 20 minutes on backups](docs/screenshots/en/vpn-log.png) |

Select ⓘ next to **Automatic checks** to see the schedule. To view individual requests, select **••• → Check → Check stability** in the profile row.

| Check schedule | Stability test · Helsinki |
| --- | --- |
| ![When Manager checks profiles, the backup and the primary VPN](docs/screenshots/en/vpn-checks.png) | ![Three rounds of Google, Cloudflare and GitHub checks with all nine requests successful](docs/screenshots/en/vpn-stability.png) |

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

Open **VPN profiles → Notifications**, enter a device name, choose a time zone and click **Save**. Both Telegram and email use the same fixed UTC offset. Send a test message to check the time without switching VPNs.

For example, a switch at 22:30 UTC on December 31 appears as 01:30 on January 1 with **UTC+03:00 · Moscow** selected. Retries keep the original event time. The default is UTC. If your region observes daylight saving time, adjust the offset manually when clocks change.

<img src="docs/screenshots/en/panel-settings.png" width="420" alt="Device name, version and settings transfer">

| Telegram | Email (SMTP) |
| --- | --- |
| ![Telegram bot and chat selection](docs/screenshots/en/notifications-telegram.png) | ![SMTP settings, network interface and STARTTLS](docs/screenshots/en/notifications-smtp.png) |

</details>

## License

The source code and original materials in this project, including documentation, synthetic test data, screenshots, and the XKeen Manager icon, are available under the [MIT License](LICENSE). See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for the terms of third-party components and DAT databases, and the [provenance record](docs/licensing/PROVENANCE.md) for the origin of release materials.

Relict conceived the project. ChatGPT and Codex assisted with development.
