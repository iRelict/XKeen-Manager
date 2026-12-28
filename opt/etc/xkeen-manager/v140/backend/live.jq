# Both listeners have fixed targets. No general-purpose proxy or WAN fallback.
def health:
    {"inbounds":[{"tag":"xkm-health-0","listen":"127.0.0.1","port":18087,"protocol":"tunnel","settings":{"network":"tcp","address":"www.gstatic.com","port":443}},{"tag":"xkm-health-1","listen":"127.0.0.1","port":18088,"protocol":"tunnel","settings":{"network":"tcp","address":"api.ipify.org","port":443}}],"routing":{"rules":[{"type":"field","inboundTag":["xkm-health-0","xkm-health-1"],"outboundTag":"vless-reality"}]}};
def live_enabled:
    .inbounds==health.inbounds and .routing.rules[0]==health.routing.rules[0];
def live_add:
    if has("inbounds") then error("Unexpected routing inbounds") else
        .inbounds=health.inbounds | .routing.rules=health.routing.rules+.routing.rules
    end;
def live_remove:
    if live_enabled then del(.inbounds,.routing.rules[0]) else error("Invalid live check configuration") end;
