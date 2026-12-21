{
    out = ""

    for (i = 1; i <= length($0); i++) {
        c = substr($0,i,1)
        d = substr($0,i+1,1)

        if (block) {
            if (c == "*" && d == "/") {
                block = 0
                i++
                out = out " "
            }
            continue
        }

        if (quoted) {
            out = out c

            if (escaped) {
                escaped = 0
            } else if (c == "\\") {
                escaped = 1
            } else if (c == "\"") {
                quoted = 0
            }

            continue
        }

        if (c == "\"") {
            quoted = 1
            out = out c
            continue
        }

        if (c == "/" && d == "/") {
            out = out " "
            break
        }

        if (c == "/" && d == "*") {
            block = 1
            i++
            out = out " "
            continue
        }

        out = out c
    }

    print out

    if (quoted) exit 1
}

END {
    if (quoted || block) exit 1
}
