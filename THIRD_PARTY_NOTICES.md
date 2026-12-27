# Сторонние компоненты и данные XKeen Manager

Перечень относится к исходному пакету менеджера. Исполняемые файлы среды и базы DAT поставляются отдельно. В таблицах указаны условия проверенных upstream-источников. Для компонентов, установленных на устройстве, учитывайте конкретную сборку и её уведомления.

## Среда выполнения и локальные тесты

| Компонент | Лицензия или условия upstream |
| --- | --- |
| XKeen | Форк `jameszeroX/XKeen` публикует BSD-3-Clause. Версия и источник установленного экземпляра зависят от окружения владельца. [Лицензия форка](https://github.com/jameszeroX/XKeen/blob/main/LICENSE) · [Исходный проект XKeen](https://github.com/Skrill0/XKeen) |
| Xray-core | MPL-2.0 в использованной для локальных проверок версии v25.8.3. [Xray-core v25.8.3](https://github.com/XTLS/Xray-core/blob/v25.8.3/LICENSE) |
| jq | Код jq — MIT. В `COPYING` перечислены отдельные условия для документации и включённых компонентов. [jq 1.8.2](https://github.com/jqlang/jq/blob/jq-1.8.2/COPYING) |
| lighttpd | BSD-3-Clause. [lighttpd](https://github.com/lighttpd/lighttpd1.4/blob/master/COPYING) |
| curl | Лицензия `curl`. [Copyright and Permission Notice](https://curl.se/docs/copyright.html) |
| Оболочка и системные утилиты | Лицензии зависят от поставщика команд. BusyBox использует GPL v2. Исходный файл `flock.c` в util-linux помечен MIT. Для GNU Coreutils проверьте лицензию конкретной утилиты и пакета. [BusyBox](https://www.busybox.net/license.html) · [flock в util-linux](https://github.com/util-linux/util-linux/blob/master/sys-utils/flock.c) · [GNU Coreutils](https://github.com/coreutils/coreutils/blob/master/COPYING) |
| Python и браузер | Для локальных тестов. Python использует PSF License Version 2 и содержит компоненты с отдельными условиями. Для бинарной сборки Chrome применяются условия Google и уведомления компонентов. [Python](https://docs.python.org/3/license.html) · [Google Chrome](https://www.google.com/chrome/terms/) |

## Источники DAT

Установщик сверяет недостающие базы по [списку версий и SHA-256](defaults/sources.txt). Пакет менеджера не содержит самих DAT.

Штатный каталог `opt/etc/xkeen-manager/v140/dat-repositories.json` содержит ссылки на загрузки V2Fly, Loyalsoldier и RunetFreedom. Остальные перечисленные ниже источники распознаются справочником интерфейса. Базы и агрегированные данные могут содержать материалы с дополнительными условиями.

| Источник | Опубликованные условия |
| --- | --- |
| V2Fly GeoSite, `domain-list-community` | MIT. [V2Fly domain-list-community](https://github.com/v2fly/domain-list-community/blob/master/LICENSE) |
| V2Fly GeoIP | CC BY-SA 4.0. Upstream отдельно указывает CC BY 4.0 для данных DB-IP. [V2Fly GeoIP](https://github.com/v2fly/geoip#license) |
| Loyalsoldier `v2ray-rules-dat` | GNU GPL v3 в репозитории. Для включённых данных учитывайте их происхождение. [Loyalsoldier](https://github.com/Loyalsoldier/v2ray-rules-dat/blob/master/LICENSE) |
| RunetFreedom `russia-v2ray-rules-dat` | GNU GPL v3 в репозитории. Для включённых данных учитывайте их происхождение. [RunetFreedom](https://raw.githubusercontent.com/runetfreedom/russia-v2ray-rules-dat/main/LICENSE) |
| Re:filter | MIT в репозитории. [Re:filter](https://github.com/1andrevich/Re-filter-lists/blob/main/LICENSE) |
| `zkeen-domains` и `zkeen-ip` | Оба README содержат ограничение коммерческого использования. Для сборок не подтверждена единая разрешительная лицензия. У `zkeen-domains` есть связь с MIT-лицензированным `domain-list-community`, поэтому условия конкретных включённых данных следует проверять по источнику. [zkeen-domains](https://github.com/jameszeroX/zkeen-domains#readme) · [zkeen-ip](https://github.com/jameszeroX/zkeen-ip#readme) |

Имя файла и его псевдонимы помогают распознать формат и возможный источник. Для проверки лицензии конкретной базы используйте происхождение файла и уведомления её выпуска.
