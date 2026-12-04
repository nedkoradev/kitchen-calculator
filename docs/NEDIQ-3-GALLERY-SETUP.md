# Общи снимки в NED-IQ v3

Новите снимки се записват в публичното хранилище `nedkoradev/nediq-gallery`, клон `main`, папка `photos/`. Функцията използва съществуващия Cloud Run и Firebase Authentication. Сървърът проверява JPG/JPEG, PNG и WebP до 10 MiB, прилага EXIF ориентацията и преобразува в WebP с дълга страна до 1600 px. Пропорциите се запазват, малките снимки не се уголемяват. В редакторите на материали и уреди бутонът „Избери снимка“ отваря общата галерия за избор на изображение.

## Еднократна настройка след одобрение

1. В GitHub отворете [Fine-grained personal access tokens](https://github.com/settings/personal-access-tokens/new). Изберете resource owner `nedkoradev`, **Only select repositories → nediq-gallery**, **Repository permissions → Contents → Read and write** и срок например 90 дни. GitHub добавя Metadata (read) автоматично. Създайте токена и го пазете само до въвеждане в Secret Manager. Оставете `main` в галерията достъпен за този ограничен запис, без да променяте защитите на основното хранилище.
2. В Firebase Console → Authentication → Users за проект `kitchen-designer-9d437` копирайте **User UID** на администратора с потвърден Google вход. Използвайте UID, а не имейл.
3. Оператор с разрешение да управлява Secret Manager изпълнява командите в одобрен административен терминал с Bash и инсталиран `gcloud`. Създаването на secret се прави само веднъж. При ротация повторете само въвеждането и `versions add`.

   ```bash
   project=kitchen-designer-9d437
   secret=nediq-gallery-github-token
   runtime=ned-iq-v3-public@kitchen-designer-9d437.iam.gserviceaccount.com

   gcloud services enable secretmanager.googleapis.com --project "$project"
   gcloud secrets create "$secret" --project "$project" --replication-policy=automatic

   set +x
   read -rs -p 'GitHub token: ' gallery_token
   printf '\n'
   printf '%s' "$gallery_token" | gcloud secrets versions add "$secret" --project "$project" --data-file=-
   unset gallery_token

   gcloud secrets add-iam-policy-binding "$secret" --project "$project" \
     --member="serviceAccount:$runtime" --role=roles/secretmanager.secretAccessor
   ```

4. В `kitchen-calculator` → Settings → Environments → `public-v3` → Environment variables добавете `NEDIQ_GALLERY_ADMIN_UID` с UID от стъпка 2 и `NEDIQ_GALLERY_SECRET_VERSION` с числото от изхода на `versions add`, например `2`. Самият токен остава в Secret Manager. Настройте и двете стойности преди одобреното сливане, за да влязат в автоматичното публикуване. Workflow-ът подава UID като променлива на Cloud Run и закача фиксираната версия на secret като `NEDIQ_GALLERY_GITHUB_TOKEN`. Съществуващият процес проверява новата ревизия преди да пренасочи трафика.
5. След публикация влезте като администратор. В Настройки → Снимки за фладер → „Отвори галерията“ → „Добави снимки“ качете разрешен за публикуване тестов JPG над 1600 px. Проверете, че новият файл е WebP с дълга страна 1600 px. Изберете го в редактора на материал и в редактора на уред, запишете и отворете отново. С втори акаунт проверете, че снимката е видима и качването е недостъпно.

## Разходи и поддръжка

Публично GitHub хранилище и fine-grained token не изискват отделен платен GitHub абонамент. Cloud Run и Secret Manager остават в съществуващия Google Cloud проект, по неговите тарифи и квоти. При изтичане или компрометиране на токена добавете нова secret версия, обновете номера в deployment environment за следващото одобрено внедряване и оттеглете стария токен след успешна проверка. За незабавно прекратяване на запис оттеглете токена в GitHub.

## Диагностика на отказ при качване

В Logs Explorer филтрирайте по `resource.type="cloud_run_revision"`, `resource.labels.service_name="nediq-v3-public"` и `jsonPayload.event="nediq-gallery-upload-failed"`. Полетата `reason` и `upstreamStatus` разграничават невалиден токен (401), недостатъчни права или правило на клона (403), недостъпно хранилище (404), ограничение на заявките, конфликт и мрежов проблем. Проверете коя версия на Secret Manager е закачена към активната ревизия. При 401 подменете токена, при 403/404 сверете избраното хранилище, срока на токена, правото Contents: Read and write и правилата на `main`. Логът не включва стойността на токена, името на снимката или тялото на GitHub отговора.


## Ротация след проблем с версия 1

При включена галерия автоматичното публикуване използва версия 2, ако номерът в GitHub environment е празен или все още е `1`. При бъдеща ротация задайте номера на новата Secret Manager версия. Преди пренасочване на трафика workflow-ът проверява действителния secret reference на новата Cloud Run ревизия. След пренасочване проверява и дали публичният маршрут на галерията е активен.

Cloud Run създава нова ревизия дори при редакция само на secret binding. Автоматичното име на ръчно създадена ревизия обикновено не следва формата `nediq-v3-public-gh-<run>-<attempt>`, изискван от release metadata. Ротацията се прилага чрез следващото автоматично внедряване, което задава едновременно името на ревизията и release метаданните.
