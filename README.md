# KOMI 팩 레지스트리

KOMI 앱의 확장 팩 중 **검수한 것만** 올라가는 곳이에요. KOMI 앱은 설정 → 확장 팩 → 둘러보기에서 이 저장소의 `index.json`을 읽어 목록을 보여 주고, 사용자가 고른 팩을 받아 설치해요. 사용자는 앱 화면만 봐요.

## 원칙

- **검수한 팩만 올라가요.** 누가 올리든(우리 팀이든 다른 사람이든) 이 저장소에 PR을 열고, 검수한 사람이 승인해야 main에 들어가요. main에 들어간 것만 발행돼요.
- **코드 팩은 우리가 빌드해요.** 코드 팩은 앱과 같은 권한으로 돌아요(대화, 설정, 팩의 데이터). 그래서 만든 사람의 파일을 받지 않고, 검수한 소스 커밋을 이 저장소의 CI가 KOMI 앱의 `komi-pack build`로 직접 빌드해요. index에는 소스 커밋과 빌드에 쓴 앱 커밋이 남아요.
- **명세 팩은 파일 그대로예요.** 명세 팩(앱의 팩 만들기로 만든 것)은 코드 없이 에이전트 설명만 있어서, 검수한 파일을 그대로 올려요. 명세 팩 안에 코드가 있으면 거절해요.
- **한 버전은 한 번만 발행해요.** 같은 버전을 다시 올리지 않아요. 고친 팩은 버전을 올려서 다시 검수받아요.
- **받은 파일은 앱이 확인해요.** 앱은 index에 적힌 sha256과 받은 파일을 대조하고, 이 저장소의 릴리스 주소에서만 받아요.

## 구조

- `packs/<id>.json`: 검수한 팩 하나(등록 파일). 아래 형식.
- `packs/<id>-<version>.komipack`: 명세 팩의 파일(명세 팩만).
- `index.json`: 앱이 읽는 목록. 발행 CI가 만들어요. 손으로 고치지 않아요.
- `scripts/registry.mjs`: 등록 파일과 index를 검사하고 index를 갱신해요. `scripts/build-pack.sh`: 등록된 팩을 발행할 때와 같게 빌드해요.

### 등록 파일

코드 팩:

```json
{
  "id": "komi-finance",
  "kind": "code",
  "source": { "repo": "owner/komi-finance", "commit": "<40자리 커밋>" },
  "reviewed": { "by": "<검수한 사람>", "at": "2026-11-28", "notes": "무엇을 봤는지" }
}
```

명세 팩:

```json
{
  "id": "running-log",
  "kind": "spec",
  "file": "packs/running-log-1.0.0.komipack",
  "reviewed": { "by": "<검수한 사람>", "at": "2026-11-28" }
}
```

### index.json

```json
{
  "format": "komi-registry/1",
  "updatedAt": "…",
  "packs": [
    {
      "id": "komi-finance", "name": "KOMI Finance", "version": "0.2.0", "description": "…",
      "kind": "code", "api": "1.3", "capabilities": ["screen-reader"],
      "url": "https://github.com/aat-team/komi-packs/releases/download/komi-finance-v0.2.0/komi-finance-0.2.0.komipack",
      "sha256": "…", "size": 540428,
      "source": { "repo": "…", "commit": "…" }, "builder": "aat-team/komi-mobile@…",
      "reviewed": { "by": "…", "at": "…" }
    }
  ]
}
```

팩마다 최신 버전 하나만 있어요. 앱은 자기 팩 API와 맞지 않는 팩(`api`)을 목록에서 빼요.

## 팩 올리기

1. 코드 팩: 팩의 버전을 올리고(`package.json`의 `version`), 그 커밋을 소스 저장소에 push해요. 명세 팩: KOMI 앱의 설정 → 확장 팩 → 그 팩의 "파일로 저장"으로 파일을 꺼내요(휴대폰의 Download/KOMI에 설치된 그대로 저장돼요).
2. 이 저장소에 `packs/<id>.json`을 더하거나 고치는 PR을 열어요. 명세 팩이면 파일도 `packs/<id>-<version>.komipack`으로 함께요.
3. CI(check)가 등록 파일을 검사하고, 같은 저장소의 PR이면 발행될 파일을 실제로 빌드해 sha256을 보여 줘요.
4. 검수: 소스(그 커밋)를 읽고, 팩이 쓰는 능력(`capabilities`, 예: 다른 앱 화면 읽기)이 하는 일에 맞는지, 앱 밖으로 무엇을 보내는지, 설명이 사실인지 봐요. 승인한 사람을 `reviewed`에 적어요.
   - 공유 받는 화면(`KomiAgent.share`, 팩 API 1.4)이 있는 팩: `accepts(text)`는 사용자가 다른 앱에서 KOMI로 공유하는 모든 글을, 그 팩을 고르기 전에 봐요. 그래서 글을 보고 받을지 답만 해야 하고, 글을 저장하거나 기록하거나 어디로 보내면(`fetch`, WebSocket, 파일, 저장해 두는 변수, 나중에 보내는 타이머 등) 거절해요. 공유 받는 화면(`Component`)도 받은 글을 모델이나 앱 밖으로 보내지 않아야 해요. 앱은 `accepts`가 도는 동안 시작한 요청을 접속 기록에 "공유한 글을 살피던 팩의 요청"으로 따로 보여 주지만, 그건 알려 줄 뿐 막지는 않으니 검수에서 소스로 확인해요.
5. main에 합치면 CI(publish)가 빌드하고 `<id>-v<version>` 릴리스로 올린 뒤 `index.json`을 갱신해요.

## 설정

- 시크릿 `PACK_SOURCES_TOKEN`: `aat-team/komi-mobile`(빌드 도구)과 비공개 팩 소스를 읽는 토큰. 소스가 여러 계정에 있으면 한 토큰으로 모두 읽을 수 있어야 해요(fine-grained 토큰은 계정 하나만 돼요).
- 변수 `BUILDER_REF`(선택): 빌드에 쓸 KOMI 앱 브랜치. 기본 `main`.

## 시험

```
npm test        # scripts/registry.mjs
npm run check   # 등록 파일과 index.json
WORK=/tmp/w OUT=/tmp/o LOCAL_REPOS=<저장소들이 있는 폴더> bash scripts/build-pack.sh <id>   # 로컬에서 빌드해 보기
```
