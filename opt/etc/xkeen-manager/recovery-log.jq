# Journal identity is independent of PID. Only recovery counters use live sessions.
def close($outcome):
    if .pending == null then .
    else
        .pending as $p |
        .events = ((.events + [($p | del(.key,.last) | .status=$outcome | .end=$ts)])[-200:]) |
        if $outcome=="restored" then .totals[$p.name].restored += 1 else . end |
        .pending=null
    end;

# v1 closed and reopened an incident in the same write on a session change.
# Fold only that exact boundary. Historical totals may include older, pruned rows.
def migrate:
    if .version==2 then .
    else
        (.events + [.pending | objects]) as $rows |
        reduce $rows[] as $row (.events=[];
            .events[-1] as $prior |
            if $prior.status=="interrupted" and $prior.end==$row.start and
               $prior.name==$row.name and $prior.mode==$row.mode then
                .events[-1]=($row | .start=$prior.start | .failed+=$prior.failed | .restarts+=$prior.restarts) |
                .totals[$row.name].incidents-=1
            else .events+=[$row] end) |
        if .pending then
            .pending=.events[-1] | .events=.events[:-1] |
            .pending.key=((.pending.key|split("/")[0])+"/") | .pending.last=$ts
        else . end |
        .version=2
    end;

# A switch closes the live probe burst but the same event remains on watch.
# Do not assume the last row belongs to the primary: the backup may fail too.
def watched:
    .watch as $w |
    if $w then (.events | map(.name==$w.name and .backupAt==$w.at) | rindex(true)) else null end;
def stopwatch:
    watched as $i |
    if $i!=null then .events[$i].follow="stopped" | .events[$i].stoppedAt=$ts else . end |
    del(.watch);
def follow($reserve):
    watched as $i |
    if $i==null or .watch.name!=$name or (.watch.reserve // .events[$i].backup)!=$reserve then stopwatch
    elif $ts < .events[$i].backupAt then stopwatch
    else
        .events[$i] |= (
            if $event=="returned" then .follow="returned" | .returnedAt=$ts
            elif $event=="paused" then .follow="manual"
            elif $event=="return_failed" then .returnFailedAt=$ts | .follow="watching"
            else
                .follow="watching" | .probes+=1 | .lastProbe=$ts |
                .streak=($ARGS.named.streak // 0) |
                if $event=="answer" then
                    .answers+=1 | .firstReply //= $ts |
                    if .streak==1 then .stableFrom=$ts else . end |
                    if .streak>=6 then .confirmedAt=$ts else . end
                else
                    del(.stableFrom) |
                    if $event=="probeError" then .errors+=1 else .misses+=1 | .lastMiss=$ts end
                end
            end) |
        if $event=="returned" then del(.watch) else . end
    end;

($old[0] // {since:$ts, totals:{}, pending:null, events:[]}) | migrate |
($ARGS.named.reserve // "") as $reserve |
if $event=="init" then .
elif $event=="stopwatch" then stopwatch |
    if .pending.mode=="off" then close("interrupted") else . end
elif $event=="replacement" then
    # Keep watching the original incident through multiple backup changes.
    if .pending.name==$name then
        close("switched") | .events[-1] += {backup:$reserve,backupAt:$ts,follow:"stopped",stoppedAt:$ts}
    else . end |
    if .watch then .watch.reserve=$reserve else . end
elif $event=="backup" then
    stopwatch |
    if .pending.name!=$name then
        close("interrupted") |
        .totals[$name] //= {incidents:0,restored:0,restarts:0} |
        .totals[$name].incidents+=1 |
        .pending={name:$name,mode:$mode,start:null,failed:3,restarts:0}
    else . end |
    close("switched") |
    .events[-1] += {backup:$reserve,backupAt:$ts,follow:$ARGS.named.follow,probes:0,answers:0,misses:0,errors:0} |
    .watch={name:$name,at:$ts}
elif $event=="reserveFail" or $event=="internetDown" then
    if .pending.name==$name then
        if $event=="internetDown" then .pending.internetDownAt //= $ts else . end |
        .pending.reserveFailedAt=$ts | .pending.reserveFailure=$ARGS.named.reason | .pending.reserveFailures+=1
    else . end
elif ($event | IN("answer","miss","probeError","returned","paused","return_failed")) then
    follow($reserve) |
    if $event=="returned" and .pending.name==$reserve then
        close("switched") | .events[-1] += {backup:$name,backupAt:$ts,follow:"stopped",stoppedAt:$ts}
    else . end
elif $event=="idle" then
    if .pending.mode=="off" then . else close("interrupted") end
elif $event=="switched" then
    if .pending.name==$name then close("switched") else . end
elif $event=="interrupt" then close("interrupted")
else
    if .pending!=null and
       (.pending.name!=$name or .pending.mode!=$mode or
        (.pending.key!=$key and .pending.key!=(($key|split("/")[0])+"/")) or
        $ts < .pending.last or $ts-.pending.last>300)
    then close("interrupted") else . end |
    if .pending and $event!="unavailable" then .pending.key=$key | .pending.last=$ts else . end |
    if $event=="failed" or $event=="protected" then
        if .pending==null then
            .totals[$name] //= {incidents:0,restored:0,restarts:0} |
            .totals[$name].incidents+=1 |
            .pending={name:$name,mode:$mode,key:$key,start:$ts,last:$ts,failed:0,restarts:0}
        else . end |
        .pending.failed+=1 |
        .pending.status=(if $event=="protected" then "protected" else "retrying" end)
    elif $event=="restarted" and .pending!=null then
        .pending.restartAt=$ts | .pending.restarts+=1 | .totals[$name].restarts+=1
    elif $event=="success" then close("restored")
    # The restart budget is exhausted, but probes and failover continue.
    elif $event=="monitoring" and .pending then .pending.status="exhausted"
    elif $event=="exhausted" then close("exhausted")
    else . end
end
