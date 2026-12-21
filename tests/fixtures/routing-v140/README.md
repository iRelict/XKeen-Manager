# Тестовые конфигурации маршрутизации v1.4.0

Оба набора синтетические. Они моделируют условия из `PROJECT_PLAN.md` для локального прогона jq. Порядок правил и состав категорий выбраны для тестов. Конфигурации устройств и реальные DAT в наборы не входят. Файлы предназначены для фильтров маршрутизации и не образуют полный конфиг Xray.

| Набор | Сценарий | Результат на v1.4.0 |
| --- | --- | --- |
| KN-1011 (MIPS) | `selective`, ASN перед fallback, force-proxy первым, заполнены все четыре пользовательских поля | Сборка jq проходит. Guard `private` и четыре пользовательских правила следуют за force-proxy. |
| NC-1012 (ARM64) | `selective`, ASN отсутствует, правила без `type`, 18 категорий включены. Синтетическое системное правило идёт перед force-proxy. Запрос добавляет домен напрямую. | Состояние до запроса собирается. Новый запрос останавливается на `routing-custom.jq` с `Unexpected routing structure`. Это тест гипотезы о порядке, который вызвал ошибку в ТЗ. |

В каждом наборе `routing-original.json` служит базой сборщика, `05_routing.json` — снимком применённых правил, `routing-catalog.json` — добавлениями к базе. В `routing-profiles.json` лежит сохранённый профиль, соответствующий действующему состоянию. `apply-request.json` содержит тело запроса к `routing-v140.cgi`. Домены в запросах используют `.example`, а IP-адреса — диапазоны для документации. Сохранены технические идентификаторы `private`, `ru`, CDN77 и inbound/outbound-теги, используемые v1.4.0.

## Локальный прогон фильтров

Из корня репозитория в POSIX-совместимой оболочке с jq. Для второго набора замените `KN-1011` на `NC-1012`. Команды читают файлы и передают JSON по stdin. CGI, перезапуск XKeen и сетевые обращения в прогоне отсутствуют.

```sh
set -eu
fixture=tests/fixtures/routing-v140/KN-1011
filters=opt/etc/xkeen-manager/v140/backend

request="$fixture/apply-request.json"
catalog=$(jq -c . "$fixture/routing-catalog.json")
enabled=$(jq -c .enabled "$request")
options=$(jq -c .options "$request")
custom=$(jq -ce .custom "$request" | jq -ce -f "$filters/routing-custom-validate.jq")
asn=$(jq -c '
    [.routing.rules[] | select(.ruleTag == "custom-asn-vpn") | .ip]
    | first // []
' "$fixture/05_routing.json")

base=$(jq -ce --argjson catalog "$catalog" \
    -f "$filters/routing-catalog.jq" "$fixture/routing-original.json")
build1=$(printf '%s\n' "$base" | jq -ce --argjson enabled "$enabled" \
    -f "$filters/routing-build.jq")
build2=$(printf '%s\n' "$build1" | jq -ce --argjson asn "$asn" '
    (.routing.rules[] | select(.ruleTag == "custom-asn-vpn") | .ip) = $asn
')
build3=$(printf '%s\n' "$build2" | jq -ce --argjson custom "$custom" \
    -f "$filters/routing-custom.jq")
printf '%s\n' "$build3" | jq -e --argjson options "$options" \
    -f "$filters/routing-options.jq"
```

Для проверки исходного состояния подставьте пустые пользовательские списки из сохранённого профиля и сравните результат с `05_routing.json`. Для проверки режима `foreign` используйте `enabled=[]` и `options.mode="foreign"`, как делает `routing-prepare.sh`. Чтобы проверить обработку отсутствующего ASN в NC-1012, оставьте пользовательские списки пустыми и задайте `options.asnEnabled=true`. Ожидается `ASN is not configured`. Для проверки кнопок в NC-1012 держите сохранённый профиль выбранным, снимите CDN77 в черновике, смоделируйте успешное применение с повторным чтением, затем верните категорию в черновик.
