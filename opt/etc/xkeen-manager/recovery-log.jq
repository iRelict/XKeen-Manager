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

($old[0] // {since:$ts, totals:{}, pending:null, events:[]}) | migrate |
if $event=="init" then .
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
        .pending.restarts+=1 | .totals[$name].restarts+=1
    elif $event=="success" then close("restored")
    elif $event=="exhausted" then close("exhausted")
    else . end
end
