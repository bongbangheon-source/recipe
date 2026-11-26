# What's in My Fridge?

냉장고에 있는 식재료, 조리 시간, 요리 실력, 취향, 제외 재료를 입력해 Food.com 레시피를 추천받는 웹앱입니다.

## 아키텍처

- Next.js App Router, TypeScript, React, Tailwind CSS가 추천 화면과 실험 화면을 제공합니다. 브라우저는 같은 출처의 `/api/recommend`와 `/api/experiments`에만 추천 요청을 보냅니다.
- Python/pandas로 CSV를 정제해 고정 seed의 중첩 표본을 생성합니다. Node 적재 스크립트가 입력 해시를 확인해 필요한 임베딩만 생성하고, Neon PostgreSQL의 `public.recipes`에 원본 데이터와 벡터를 저장합니다.
- 서버는 검색 질의를 임베딩하고 pgvector Exact Search를 수행합니다. Enhanced는 SQL 사전 필터와 재정렬을 추가합니다. OpenAI Responses API가 후보를 선택하면 서버가 ID·시간·제외 재료를 검증하고 원본 필드를 채웁니다.

## 데이터 출처 및 공개 조건

[Kaggle Food.com Recipes and Interactions](https://www.kaggle.com/datasets/shuyangli94/food-com-recipes-and-user-interactions)의 `RAW_recipes.csv`를 사용합니다. 원본 ID를 유지하고, 원본 URL을 확인하지 못한 레시피에는 데이터셋 출처를 표시합니다.

공개·재배포 전에 **선택한 Kaggle 데이터 버전의 라이선스, 데이터 제공자의 조건과 Food.com 원본 콘텐츠의 이용 조건**을 확인하세요. 원본 CSV뿐 아니라 정제 JSON, 레시피 텍스트, 벡터 사본, 공개 API와 RAG Explorer가 표시하는 원본 조리 단계도 검토 대상입니다. 현재 저장소의 설정은 원본·정제 데이터를 Git과 Next.js 배포 파일 추적에서 제외합니다.

## 환경 변수

`.env.example`을 복사해 로컬 `.env`를 만들고 필요한 값만 입력하세요. 아래 변수는 모두 서버용입니다.

| 변수 | 용도 |
|---|---|
| `OPENAI_API_KEY` | OpenAI Embeddings와 Responses API 프로젝트 키 |
| `DATABASE_URL` | Neon PostgreSQL 연결 문자열. 배포 런타임에는 읽기 전용 역할 사용 |
| `OPENAI_CHAT_MODEL` | 추천 모델 선택. 생략 시 `gpt-4.1-mini`. Lab은 비교 조건을 고정하기 위해 별도 스냅샷 사용 |
| `LAB_CORPUS_30_IDS`, `LAB_CORPUS_1000_IDS`, `LAB_CORPUS_5000_IDS` | 집합별 원본 ID 목록을 쉼표로 구분. 로컬에서는 생략 시 전처리 JSON으로 읽고, 데이터 파일을 제외한 배포 환경에서 해당 실험을 사용할 때 설정 |

## 기본 화면 실행

Node.js 22의 최신 패치 또는 Node.js 24 LTS와 Python 3가 필요합니다. Windows PowerShell에서는 다음 명령을 사용합니다.

```powershell
npm.cmd ci
npm.cmd run dev
```

[http://localhost:3000](http://localhost:3000)을 열면 냉장고 화면이 표시됩니다. 재료를 쉼표로 입력하거나 자주 쓰는 재료에서 선택하세요. 추천 후에는 카드의 상세보기에서 원본 조리 단계와 출처를 확인할 수 있고, RAG Explorer에서 실제 검색 질의와 후보, 모델 입력, 최종 선택 ID를 확인할 수 있습니다. 화면을 여는 데는 인증이 필요 없으며, 추천 요청은 Neon과 OpenAI에 연결합니다.

## 데이터 준비와 추천 연결

레시피 추천을 사용할 때 프로젝트 루트의 `.env`에 `DATABASE_URL`과 `OPENAI_API_KEY`를 설정하고, `data/raw/RAW_recipes.csv`를 준비합니다. 검색과 적재는 모두 `text-embedding-3-small`의 1,536차원 벡터를 사용합니다. `OPENAI_CHAT_MODEL`을 비워 두면 추천 생성은 `gpt-4.1-mini`를 사용합니다.

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe scripts/preprocess.py
npm.cmd run db:init
npm.cmd run embed -- data/processed/recipes_sample.json --verify
```

전처리는 `data/processed`에 30건, 1,000건, 5,000건 규모의 중첩 JSON 표본을 저장하고 정제 통계를 출력합니다. 적재 명령은 지정한 입력 파일의 레시피별 `embedding_text`를 임베딩합니다.

### 대량 적재와 비용 확인

아래 적재 명령은 OpenAI와 Neon에 연결합니다. 5,000건 적재는 승인 후 실행합니다.

```powershell
npm.cmd run embed -- data/processed/recipes_1000.json
npm.cmd run embed -- data/processed/recipes.json
```

`embed:estimate`는 파일을 로컬에서 토큰화해 전체 입력을 처음 처리할 때의 예상 토큰·비용을 출력합니다. 실제 재실행 비용은 DB에서 재사용한 벡터만큼 줄어듭니다. 단가는 [OpenAI 모델 가격](https://developers.openai.com/api/docs/models/text-embedding-3-small)에서 확인할 수 있습니다.

```powershell
npm.cmd run embed:estimate -- data/processed/recipes_1000.json
npm.cmd run embed:estimate -- data/processed/recipes.json
```

중단되거나 실패하면 같은 명령을 다시 실행하세요. 완료된 배치는 DB에 남습니다. 모델과 입력 해시가 일치하면 기존 벡터로 원본 메타데이터만 동기화합니다. 로그에는 처리·생성·재사용·실패 건수, 응답에서 확인된 API 입력 토큰 수, 실패한 배치의 ID가 기록됩니다.

### 벡터 DB 초기화

`npm.cmd run db:init`은 루트 `.env`의 `DATABASE_URL`로 접속해 pgvector와 `public.recipes`를 준비하고 열 타입과 현재 행 수를 확인합니다. 이전 스키마에서 누락된 열은 추가하며, 기존 행의 새 필드는 적재할 때까지 비어 있습니다. 적재 시에는 임베딩 입력 텍스트의 SHA-256을 `embedding_hash`에 기록합니다.

`npm.cmd run db:check`는 승인된 환경에서 실행하는 읽기 전용 점검입니다. 행 수, 검색 모델 호환 행 수, 1,536차원 위반 건수, 현재 역할의 SELECT·쓰기 권한 여부만 출력합니다.

### Basic RAG 검색

`lib/retrieval.ts`는 보유 재료·취향·시간·실력·제외 재료를 자연어 질의로 작성하고, 같은 임베딩 모델의 레시피를 pgvector 코사인 유사도로 정렬합니다. `retrieveRecipes(input, { topK: 3 })`으로 후보 수를 바꿀 수 있습니다. 기본값은 5이고, 1~100을 지원합니다.

Basic 검색은 조리 조건을 의미 유사도 계산에 사용합니다. 최종 추천 단계에서는 [`lib/generation.ts`](lib/generation.ts)가 후보 최대 5건을 Responses API에 전달하고, 두 모드에 동일한 시간·제외 재료 검증을 적용합니다. 추정 난이도와 취향은 선호 조건입니다. API는 최대 3건의 원본 이름·시간·전체 재료·조리 단계·출처를 DB 값으로 반환하며, AI 분량·대체 제안은 `aiSuggestions`에 따로 제공합니다. 제외 재료를 입력하면 해당 제안은 생략합니다.

```powershell
npm.cmd run retrieval:check
```

검증 명령은 OpenAI 임베딩과 Neon 조회를 사용해 한국어·영어 질의, 후보 수, 유사도 순서, 응답 필드를 확인합니다.

### Enhanced RAG 검색

화면의 검색 모드에서 Enhanced를 선택하면 일부 한영 재료명이 표준 영어 이름으로 매핑됩니다. 사전으로 확인되지 않는 재료는 영어 이름을 직접 입력해야 검색을 진행합니다. API에서는 `mode: "enhanced"`와 필요시 `corrections: [{ term, english }]`를 사용합니다.

Enhanced는 최대 조리 시간과 제외 재료를 SQL에서 먼저 적용합니다. 통과한 레시피 중 코사인 유사도 상위 20건을 가져와 다음 방식으로 재정렬한 뒤 상위 5건을 추천 단계로 넘깁니다.

- 의미 점수 = (코사인 유사도 + 1) / 2
- 재료 점수 = 일치하는 표준 재료 수 / 필요한 표준 재료 수. 양쪽 재료 집합은 중복을 제거합니다.
- 최종 점수 = 0.6 × 의미 점수 + 0.4 × 재료 점수

검색 설정에서 벡터 후보 수(5~100)와 의미 가중치(0~100%)를 변경할 수 있습니다. API 옵션은 `candidateLimit`과 `semanticWeight`(0~1)입니다. RAG Explorer에서 필터 전후 건수, 각 점수, 벡터 순위와 재정렬 순위를 확인할 수 있습니다. 별칭이나 복합 재료가 누락될 수 있으며 제외 필터는 알레르기 안전을 보장하지 않습니다.

### RAG Experiment Lab

[`/lab`](http://localhost:3000/lab)에서 공정 비교(A/B/C/D)와 확장 실험(C/D)을 선택합니다. 공정 비교에서 B/C/D는 `recipes_sample.json`의 30개 ID로 제한되며, 같은 Neon 레시피 필드를 LLM에 제공합니다. A의 LLM 입력에는 레시피 데이터가 없습니다. A의 입력 조건 검사와 비교 집합의 동일 이름 존재 여부는 별개로 표시합니다.

실험은 동일한 스냅샷 모델·temperature·출력 한도·JSON 스키마를 사용합니다. Full Context는 입력을 토큰화하고 출력 예산과 여유분을 더해 모델 컨텍스트 한도를 확인합니다. 결과 표의 입출력·캐시·임베딩 토큰은 OpenAI가 반환한 수치이며 비용은 공개 단가로 산정합니다. C/D 검색 시간은 질의 임베딩을 포함하고, B는 전체 컨텍스트 조회 시간입니다. 각 모드 전체 시간과 공통 집합 검증 시간은 별도로 표시합니다.

확장 실험은 선택한 파일의 모든 ID가 동일한 임베딩 모델로 Neon에 적재돼 있어야 실행됩니다. 실험 요청으로 추가 레시피를 임베딩하거나 적재하지 않습니다.

## 배포 전 검사

```powershell
npm.cmd run test:offline
npm.cmd run typecheck
npm.cmd run build
npm.cmd run audit:build
```

`test:offline`은 고정 테스트 데이터와 모의 OpenAI·Neon 응답을 사용합니다. `audit:build`는 확인 가능한 서버·브라우저 빌드 파일과 개발 로그를 실제 환경 변수 값과 대조하고, 배포 파일 추적에 데이터·환경 파일이 포함됐는지 검사합니다. 빌드 출력 로그를 파일에 저장했다면 경로를 `npm.cmd run audit:build -- <로그 경로>`에 추가할 수 있습니다. 이전 배포나 GitHub의 비공개 이력은 해당 위치에서 별도로 확인해야 합니다.

## GitHub와 Vercel 배포

1. 공개 범위와 데이터 권한을 확인한 뒤 GitHub 저장소를 준비합니다. 처음에는 비공개 저장소를 사용하고, push 전 추적 파일과 커밋 이력을 확인하세요. `.env.example`만 환경 변수 템플릿으로 커밋합니다. 비밀이 과거 커밋에 들어갔다면 제거와 별도로 해당 키와 DB 비밀번호를 교체하세요.

   ```powershell
   git status --short --untracked-files=all
   git check-ignore -v -- .env data/raw/RAW_recipes.csv data/processed/recipes.json
   git ls-files -- '.env*' 'data/raw/**' 'data/processed/**' RAW_recipes.csv
   ```

   아직 Git 저장소가 없다면 위 점검 전에 `git init`을 실행합니다. 새 저장소에서 포함할 파일을 검토한 뒤 커밋을 만들고, 승인된 원격에 연결해 push합니다.

   ```powershell
   git add -- .
   git diff --cached --name-only
   git commit -m "Prepare What's in My Fridge for deployment"
   git branch -M main
   git remote add origin 'https://github.com/OWNER/REPO.git'
   git push -u origin main
   ```

2. Neon 관리자 또는 적재 역할로 초기화·임베딩을 준비합니다. 배포 웹앱의 `DATABASE_URL`에는 별도의 읽기 전용 역할 연결 문자열을 사용합니다. 아래를 SQL 클라이언트에서 실제 DB 이름에 맞춰 실행하고, 비밀번호는 안전한 입력 기능으로 설정하세요. 배포 연결로 `db:check`를 실행해 `can_select: true`, `can_write: false`, `invalid_dimensions: 0`을 확인합니다. [Neon 역할 문서](https://neon.com/docs/manage/roles)

   ```sql
   CREATE ROLE fridge_runtime LOGIN;
   GRANT CONNECT ON DATABASE your_database TO fridge_runtime;
   GRANT USAGE ON SCHEMA public TO fridge_runtime;
   GRANT SELECT ON TABLE public.recipes TO fridge_runtime;
   ALTER ROLE fridge_runtime SET default_transaction_read_only = on;
   ```

   psql을 사용할 때는 `\password fridge_runtime`으로 암호를 설정합니다. DB 초기화나 임베딩 적재는 이 역할로 실행하지 않습니다.

3. Vercel에서 **Add New → Project**로 GitHub 저장소를 가져옵니다. 프레임워크는 Next.js, 설치와 빌드는 `npm ci`와 `npm run build`를 사용합니다. Preview·Production 범위에 `OPENAI_API_KEY`와 읽기 전용 `DATABASE_URL`을 Secret 환경 변수로 등록합니다. `NEXT_PUBLIC_` 접두사를 사용하거나 로그에 출력하면 안 됩니다. Lab을 공개하려면 재배포가 허용된 집합에 한해 로컬 JSON의 ID만 해당 환경 변수로 복사합니다. 데이터 파일과 관리자 연결 문자열은 업로드하지 않습니다. [Vercel GitHub 연동](https://vercel.com/docs/git/vercel-for-github) · [Vercel 환경 변수](https://vercel.com/docs/environment-variables/sensitive-environment-variables)

   ```powershell
   (.\.venv\Scripts\python.exe -c "import json; from pathlib import Path; p=Path('data/processed/recipes_sample.json'); print(','.join(str(r['id']) for r in json.loads(p.read_text(encoding='utf-8'))))") | Set-Clipboard
   ```

4. 공개 전에 보호된 Preview에서 추천과 Lab을 확인하고 비용 제어를 설정합니다. 코드는 서버 인스턴스별로 추천 분당 12회·동시 3개, 실험 분당 2회·동시 1개로 제한하고, 초과 시 `429`와 `Retry-After`를 반환합니다. Lab은 모드당 추정 입력 32,000토큰과 출력 4,000토큰을 넘기지 않도록 검사합니다. OpenAI 웹 요청은 타임아웃과 최대 1회 재시도를 사용합니다.

   배포 환경의 인스턴스별 제한은 분산 한도가 아닙니다. Vercel Firewall에서 두 POST 경로에 분산 제한을 적용하고, 특히 Lab은 보호된 환경에 두거나 별도 제한을 설정하세요. OpenAI 프로젝트에 지출 알림과 하드 한도를 설정하고, 전파 지연으로 한도를 소폭 초과할 수 있음을 고려하세요. [Vercel WAF Rate Limiting](https://vercel.com/docs/vercel-firewall/vercel-waf/rate-limiting) · [OpenAI 지출 한도](https://developers.openai.com/api/docs/guides/spend-limits)
