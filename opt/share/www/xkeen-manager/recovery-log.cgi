#!/bin/sh
export PATH=/opt/sbin:/opt/bin:/usr/sbin:/usr/bin:/sbin:/bin
dir=/opt/etc/xkeen-manager
reply() {
    printf 'Status: %s\r\nContent-Type: application/json\r\nCache-Control: no-store\r\n\r\n%s\n' "$1" "$2"
    exit
}
[ "$REMOTE_USER" = admin ] && [ -n "$XKM_ALLOWED_HOST" ] && [ "$HTTP_HOST" = "$XKM_ALLOWED_HOST" ] &&
    [ "$HTTP_X_XKEEN_MANAGER" = 1 ] || reply '403 Forbidden' '{}'
[ "$REQUEST_METHOD" = GET ] || reply '405 Method Not Allowed' '{}'
log=$dir/recovery-log.json
[ -f "$log" ] || log=/dev/null
history=$dir/vpn-history.json
config=$dir/failover.json
[ -s "$history" ] || history=/dev/null
[ -s "$config" ] || config=/dev/null
data=$(jq -cen --slurpfile history "$history" --slurpfile cfg "$config" --slurpfile meta "$dir/meta.json" --slurpfile log "$log" '
    def public: {name,mode,status,start,end,failed,restarts,restartAt,backup,backupAt,follow,source,
        internetDownAt,reserveFailedAt,reserveFailure,reserveFailures,probes,answers,misses,errors,streak,lastProbe,
        firstReply,lastMiss,stableFrom,confirmedAt,returnedAt,returnFailedAt,stoppedAt}
        | with_entries(select(.value!=null));
    ($log[0] // {since:null,totals:{},events:[]}) |
    {since,totals,pair:($cfg[0]|{primary,reserve,enabled}),
     transitions:(($history[0] // []) | map({at,kind,from,to,fromRole,role,fromTitle,toTitle})),
     profiles:(
        ((.totals|keys) + ($meta[0].profiles|keys)) | unique |
        map(. as $id | {name:$id,title:($meta[0].profiles[$id].title // $id)})
    ),events:(([.pending | objects] + (.events|reverse)) | map(public))}
' 2>/dev/null) || reply '503 Unavailable' '{}'
reply '200 OK' "$data"
