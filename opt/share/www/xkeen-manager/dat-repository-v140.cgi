#!/bin/sh

PATH=/opt/bin:/opt/sbin:/usr/bin:/usr/sbin:/bin:/sbin
export PATH

set -eu
umask 077

DIR=/opt/etc/xkeen-manager/v140
DAT=/opt/etc/xray/dat
META="$DIR/source-metadata"
CATALOG="$DIR/dat-repositories.json"

response() {
    printf 'Status: %s\r\n' "$1"
    printf 'Content-Type: application/json; charset=utf-8\r\n'
    printf 'Cache-Control: no-store\r\n\r\n'
    printf '%s\n' "$2"
    exit 0
}

error() {
    response "$1" "$(jq -nc --arg message "$2" '{message:$message}')"
}

repository_size() {
    headers=$(curl -q -fsSIL --proto '=https' --proto-redir '=https' \
        --connect-timeout 4 --max-time 8 --max-redirs 5 "$1" 2>/dev/null) || return 1
    printf '%s\n' "$headers" | awk '
        /^HTTP\// { bytes=""; status=$2 }
        tolower($1) == "content-length:" { bytes=$2; sub(/\r$/, "", bytes) }
        END { if (status == 200 && bytes ~ /^[1-9][0-9]*$/) print bytes; else exit 1 }
    '
}

[ "${REMOTE_USER:-}" = admin ] &&
[ -n "${XKM_ALLOWED_HOST:-}" ] && [ "${HTTP_HOST:-}" = "$XKM_ALLOWED_HOST" ] ||
    error "403 Forbidden" "Доступ запрещён"

work=$(mktemp -d "$DIR/repository-api.XXXXXX")
trap 'rm -rf "$work"' EXIT
trap 'exit 1' HUP INT TERM

case "${REQUEST_METHOD:-}" in
    GET)
        jq -c '.[]' "$CATALOG" > "$work/entries" ||
            error "500 Internal Server Error" "Ошибка каталога"

        # Probe only configured URLs. Each request fetches response headers only.
        while IFS= read -r entry; do
            id=$(printf '%s' "$entry" | jq -er '.id | strings') ||
                error "500 Internal Server Error" "Ошибка каталога"
            case "$id" in
                ''|*[!a-z0-9-]*) error "500 Internal Server Error" "Ошибка каталога" ;;
            esac
            url=$(printf '%s' "$entry" | jq -er '.url | strings | select(startswith("https://"))') ||
                error "500 Internal Server Error" "Ошибка каталога"
            (repository_size "$url" > "$work/size-$id" || :) &
        done < "$work/entries"
        wait

        while IFS= read -r entry; do
            id=$(printf '%s' "$entry" | jq -r '.id')
            kind=$(printf '%s' "$entry" | jq -r '.kind')
            slug=$(printf '%s' "$entry" | jq -r '.slug')

            case "$kind" in
                domain) file="geosite_xkm_$slug.dat" ;;
                ip) file="geoip_xkm_$slug.dat" ;;
                *) error "500 Internal Server Error" "Ошибка каталога" ;;
            esac

            exists=false
            installed=false
            size=
            if [ -s "$work/size-$id" ]; then
                IFS= read -r size < "$work/size-$id" || size=
            fi

            if [ -e "$DAT/$file" ] || [ -L "$DAT/$file" ]; then
                exists=true

                if [ -f "$DAT/$file" ] &&
                   [ ! -L "$DAT/$file" ] &&
                   [ -f "$META/$file.json" ] &&
                   jq -e --arg id "$id" '
                       .source == "repository" and
                       .repositoryId == $id
                   ' "$META/$file.json" >/dev/null 2>&1
                then
                    installed=true
                fi
            fi

            printf '%s\n' "$entry" | jq -c \
                --arg file "$file" \
                --argjson exists "$exists" \
                --argjson installed "$installed" \
                --argjson size "${size:-null}" \
                '. + {file:$file,exists:$exists,installed:$installed,downloadSize:$size}'

        done < "$work/entries" > "$work/result"

        result=$(jq -sc '{repositories:., maxDownloadSize:33554432}' "$work/result")

        response "200 OK" "$result"
        ;;

    POST)
        [ "${HTTP_X_XKEEN_MANAGER:-}" = 1 ] ||
            error "403 Forbidden" "Доступ запрещён"

        case "${CONTENT_LENGTH:-}" in
            ''|*[!0-9]*)
                error "400 Bad Request" "Некорректный запрос"
                ;;
        esac

        [ "${CONTENT_LENGTH}" -gt 0 ] &&
        [ "${CONTENT_LENGTH}" -le 1024 ] ||
            error "400 Bad Request" "Некорректный размер запроса"

        head -c "$CONTENT_LENGTH" > "$work/request.json"

        id=$(jq -er '
            .id | select(type == "string")
        ' "$work/request.json" 2>/dev/null) ||
            error "400 Bad Request" "Не указан источник"

        entry=$(jq -ce --arg id "$id" '
            [.[] | select(.id == $id)] |
            if length == 1 then .[0] else empty end
        ' "$CATALOG") ||
            error "404 Not Found" "Репозиторий не найден"

        exec 7>"$DIR/repository-download.lock"

        flock -n 7 ||
            error "409 Conflict" "Уже выполняется загрузка"

        kind=$(printf '%s' "$entry" | jq -r '.kind')
        slug=$(printf '%s' "$entry" | jq -r '.slug')

        case "$kind" in
            domain) file="geosite_xkm_$slug.dat" ;;
            ip) file="geoip_xkm_$slug.dat" ;;
            *) error "500 Internal Server Error" "Ошибка каталога" ;;
        esac

        if [ -e "$DAT/$file" ] || [ -L "$DAT/$file" ]; then
            error "409 Conflict" "Источник уже установлен или имя занято"
        fi

        if result=$("$DIR/dat-repository-install.sh" install "$id" \
            2>"$work/error.log")
        then
            response "201 Created" "$result"
        else
            rc=$?
            cp "$work/error.log" "$DIR/repository-last-error.log" || :

            case "$rc" in
                3) error "422 Unprocessable Entity" "База не прошла проверку" ;;
                4) error "409 Conflict" "Источник уже существует или выполняется другая операция" ;;
                *) error "502 Bad Gateway" "Не удалось загрузить или установить базу" ;;
            esac
        fi
        ;;

    *)
        error "405 Method Not Allowed" "Метод не поддерживается"
        ;;
esac
