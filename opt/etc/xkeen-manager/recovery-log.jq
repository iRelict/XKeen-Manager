# Single writer under xkeen-manager-failover.flock. Never store profile configurations.
# A failed first check opens an incident. The next check is retry number one.
def close($outcome):
    if .pending == null then .
    else
        .pending as $p |
        .events = ((.events + [($p | del(.key) | .status=$outcome | .end=$ts)])[-200:]) |
        if $outcome=="restored" then .totals[$p.name].restored += 1 else . end |
        .pending=null
    end;

($old[0] // {since:$ts, totals:{}, pending:null, events:[]}) |
if $event=="init" then .
elif $event=="switched" then
    if .pending.name==$name then close("switched") else . end
elif $event=="interrupt" then close("interrupted")
else
    if .pending!=null and
       (.pending.name!=$name or .pending.mode!=$mode or
        (.pending.key!=$key and $event!="restarted"))
    then close("interrupted") else . end |
    if $event=="failed" or $event=="protected" then
        if .pending==null then
            .totals[$name] //= {incidents:0,restored:0,restarts:0} |
            .totals[$name].incidents+=1 |
            .pending={name:$name,mode:$mode,key:$key,start:$ts,failed:0,restarts:0}
        else . end |
        .pending.failed+=1 |
        .pending.status=(if $event=="protected" then "protected" else "retrying" end)
    elif $event=="restarted" and .pending!=null then
        .pending.key=$key | .pending.restarts+=1 | .totals[$name].restarts+=1
    elif $event=="success" then close("restored")
    elif $event=="exhausted" then close("exhausted")
    else . end
end
