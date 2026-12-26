# Caller holds the probe lock (8), owns a private $dir and traps cleanup of $probe_pid.
probe_config() {
    jq '{
        log:{loglevel:"warning"},
        inbounds:[{
            listen:"127.0.0.1",
            port:18081,
            protocol:"socks",
            settings:{auth:"noauth"}
        }],
        outbounds:[
            .outbounds[] | select(.tag=="vless-reality")
        ]
    }' "$1" > "$dir/test.json"
}

probe_vpn() {
    probe_reason=start
    ln -s /opt/sbin/xray "$dir/xkm-probe" ||
        return 1

    XRAY_LOCATION_ASSET=/opt/etc/xray/dat \
    XRAY_LOCATION_CONFDIR="$dir" \
    "$dir/xkm-probe" run 8>&- 9>&- > "$dir/probe.log" 2>&1 &

    probe_pid=$!

    sleep 2

    kill -0 "$probe_pid" 2>/dev/null ||
        return 1

    available=false
    latency=null

    probe_reason=''
    for url in \
        https://www.gstatic.com/generate_204 \
        https://api.ipify.org
    do
        probe_rc=0
        result=$(
            exec 8>&-
            curl --noproxy "" \
                --socks5-hostname 127.0.0.1:18081 \
                --connect-timeout 8 \
                --max-time 12 \
                -s -o /dev/null \
                -w '%{http_code} %{time_total}' "$url"
        ) || probe_rc=$?

        # Only report a common, observed failure. Never forward curl/Xray logs.
        code="${result%% *}"
        case "$probe_rc" in
            0) issue=http ;;
            7) issue=local ;;
            28) issue=timeout ;;
            35|60) issue=tls ;;
            97) issue=socks ;;
            *) issue=unreachable ;;
        esac
        if [ -z "$probe_reason" ]; then
            probe_reason=$issue
        elif [ "$probe_reason" != "$issue" ]; then
            probe_reason=unreachable
        fi
        [ "$probe_rc" -eq 0 ] || continue
        case "$code" in
            200|204)
                available=true
                latency=$(printf '%s\n' "$result" | awk '{printf "%.0f", $2*1000}')
                break
                ;;
        esac
    done

    kill "$probe_pid" 2>/dev/null ||
        return 1
    wait "$probe_pid" 2>/dev/null || :
    probe_pid=""
}
