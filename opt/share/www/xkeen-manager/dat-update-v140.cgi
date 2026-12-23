#!/bin/sh

export PATH=/opt/bin:/opt/sbin:/usr/bin:/usr/sbin:/bin:/sbin

set -eu
umask 077

DIR=/opt/etc/xkeen-manager/v140
META="$DIR/source-metadata"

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

[ "${REMOTE_USER:-}" = admin ] &&
[ -n "${XKM_ALLOWED_HOST:-}" ] && [ "${HTTP_HOST:-}" = "$XKM_ALLOWED_HOST" ] ||
    error "403 Forbidden" "Доступ запрещён"

work=$(mktemp -d "$DIR/update-api.XXXXXX")
trap 'rm -rf "$work"' EXIT
trap 'exit 1' HUP INT TERM

method="${REQUEST_METHOD:-}"

case "$method" in
    GET)
        case "${QUERY_STRING:-}" in
            file=*) file="${QUERY_STRING#file=}" ;;
            *) error "400 Bad Request" "Не указан источник" ;;
        esac
        ;;

    POST)
        [ "${HTTP_X_XKEEN_MANAGER:-}" = 1 ] ||
            error "403 Forbidden" "Доступ запрещён"

        case "${CONTENT_LENGTH:-}" in
            ''|*[!0-9]*)
                error "400 Bad Request" "Некорректный запрос"
                ;;
        esac

        [ "$CONTENT_LENGTH" -gt 0 ] &&
        [ "$CONTENT_LENGTH" -le 2048 ] ||
            error "400 Bad Request" "Некорректный размер запроса"

        head -c "$CONTENT_LENGTH" > "$work/request.json"

        [ "$(wc -c < "$work/request.json")" -eq "$CONTENT_LENGTH" ] ||
            error "400 Bad Request" "Неполный запрос"

        file=$(jq -er '.file | select(type == "string")' \
            "$work/request.json") ||
            error "400 Bad Request" "Не указан источник"

        action=$(jq -er '.action | select(type == "string")' \
            "$work/request.json") ||
            error "400 Bad Request" "Не указано действие"

        sha=$(jq -er '(.sha256 // "") | select(type == "string")' \
            "$work/request.json") ||
            error "400 Bad Request" "Некорректная SHA256"

        version=$(jq -er '(.version // "") | select(type == "string")' \
            "$work/request.json") ||
            error "400 Bad Request" "Некорректная версия"
        ;;

    *)
        error "405 Method Not Allowed" "Метод не поддерживается"
        ;;
esac

case "$file" in
    ''|*[!a-z0-9._-]*)
        error "400 Bad Request" "Некорректное имя файла"
        ;;
esac

case "$file" in
    geoip_xkm_*.dat|geosite_xkm_*.dat) ;;
    *) error "409 Conflict" "Штатная база защищена" ;;
esac

meta="$META/$file.json"

state=$("$DIR/dat-update-check.sh" "$file" 2>"$work/error.log") ||
    error "409 Conflict" "Источник недоступен для обновления"

same_installation() {
    jq -e --slurpfile current "$meta" '
        .file == $current[0].file and
        .installedAt == $current[0].installedAt and
        .source == $current[0].source and
        (.url // "") == ($current[0].url // "") and
        (.repositoryId // "") == ($current[0].repositoryId // "")
    ' "$1" >/dev/null 2>&1
}

if [ "$method" = GET ]; then
    : > "$work/backups.jsonl"

    for backup in "$DIR/source-backups/$file"/version.*; do
        [ -d "$backup" ] && [ ! -L "$backup" ] || continue
        [ -f "$backup/database.dat" ] || continue
        [ -f "$backup/metadata.json" ] || continue

        same_installation "$backup/metadata.json" || continue

        jq -c --arg version "$(basename "$backup")" '
            {
                version:$version,
                date:(.updatedAt // .installedAt),
                size,
                categoryCount,
                sha256
            }
        ' "$backup/metadata.json" >> "$work/backups.jsonl"
    done

    backups=$(jq -sc 'sort_by(.date) | reverse' "$work/backups.jsonl")

    result=$(printf '%s' "$state" |
        jq -c --argjson backups "$backups" '. + {backups:$backups}')

    response "200 OK" "$result"
fi

printf '%s' "$state" | jq -e '.canUpdate' >/dev/null ||
    error "409 Conflict" "База используется в действующей конфигурации Xray"

case "$action" in
    update)
        if result=$("$DIR/dat-update.sh" "$file" "$sha" \
            2>"$work/error.log")
        then
            response "200 OK" "$result"
        else
            rc=$?
        fi
        ;;

    restore)
        case "$version" in
            ''|*[!a-zA-Z0-9.]*)
                error "400 Bad Request" "Некорректная версия"
                ;;
        esac

        case "$version" in
            version.*) ;;
            *) error "400 Bad Request" "Некорректная версия" ;;
        esac

        backup="$DIR/source-backups/$file/$version"

        [ -d "$backup" ] && [ ! -L "$backup" ] &&
        same_installation "$backup/metadata.json" ||
            error "404 Not Found" "Резервная копия не найдена"

        if result=$("$DIR/dat-update-restore.sh" "$file" "$version" \
            2>"$work/error.log")
        then
            response "200 OK" "$result"
        else
            rc=$?
        fi
        ;;

    *)
        error "400 Bad Request" "Неизвестное действие"
        ;;
esac

cp "$work/error.log" "$DIR/update-last-error.log" || :

case "$rc" in
    6) error "422 Unprocessable Entity" "Для новой версии укажите SHA256" ;;
    3) error "422 Unprocessable Entity" "Новая версия не прошла проверку" ;;
    4) error "409 Conflict" "Обновление заблокировано проверкой совместимости или зависимостей" ;;
    *) error "502 Bad Gateway" "Не удалось выполнить операцию" ;;
esac
