"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { ENHANCED_DEFAULTS, skillLevels, type RagMode, type RagTrace, type RecommendationResponse, type RecommendedRecipe, type RecipeRequest } from "../lib/recipe-types";
import { ingredientMappings } from "../lib/ingredients";

const QUICK_INGREDIENTS = ["달걀", "양파", "마늘", "감자", "토마토", "닭고기", "두부", "밥", "올리브유", "소금"];
const TIMES = [15, 30, 45, 60];
const ingredientKey = (value: string) => value.normalize("NFKC").toLowerCase();

function mergeIngredients(items: string[], draft: string) {
  const seen = new Set(items.map(ingredientKey));
  const combined = [...items];
  for (const item of draft.split(/[,，;；\n]/u).map(value => value.trim()).filter(Boolean)) {
    const key = ingredientKey(item);
    if (!seen.has(key)) {
      combined.push(item);
      seen.add(key);
    }
  }
  return combined;
}

function RecipeMeta({ recipe }: { recipe: RecommendedRecipe }) {
  return <p className="recipe-meta">
    <span><span aria-hidden="true">◷</span> {recipe.minutes}분</span>
    <span>추정 난이도 {recipe.difficultyEstimate ?? "미확인"}</span>
  </p>;
}

function RecipeDetail({ recipe, onClose }: { recipe: RecommendedRecipe; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  return (
    <dialog ref={ref} className="recipe-dialog" aria-labelledby="detail-title" onClose={event => {
      if (!event.currentTarget.open) onClose();
    }}>
      <div className="dialog-top">
        <div><RecipeMeta recipe={recipe} /><h2 id="detail-title">{recipe.name}</h2></div>
        <form method="dialog"><button className="close-button" aria-label="상세 닫기">×</button></form>
      </div>
      <p className="detail-reason">{recipe.reason}</p>
      <div className="detail-columns">
        <section>
          <h3>전체 재료</h3>
          <ul className="detail-ingredients">{recipe.ingredients.map((item, index) => <li key={index}>
            {item}<span>{recipe.availableIngredients.includes(item) ? "보유" : "부족"}</span>
          </li>)}</ul>
        </section>
        <section>
          <h3>원본 조리 방법</h3>
          <ol className="step-list">{recipe.steps.map((step, index) => <li key={index}>{step}</li>)}</ol>
        </section>
      </div>
      {recipe.aiSuggestions.length > 0 && <section className="ai-suggestions">
        <h3>AI 제안</h3>
        <ul>{recipe.aiSuggestions.map((suggestion, index) => <li key={index}>
          <strong>{suggestion.kind === "quantity" ? "분량" : "대체 재료"} · {suggestion.ingredient}</strong>
          <p>{suggestion.suggestion}</p>
        </li>)}</ul>
      </section>}
      <p className="detail-source">Food.com ID {recipe.id}
        {recipe.source.url && <> · <a href={recipe.source.url}>원본 레시피</a></>}
        {recipe.source.dataset && <> · <a href={recipe.source.dataset}>Kaggle 데이터셋</a></>}
        {!recipe.source.url && " · 개별 원본 링크 미확인"}
      </p>
    </dialog>
  );
}

function Explorer({ trace }: { trace?: RagTrace }) {
  return (
    <section className="explorer" id="explorer" aria-labelledby="explorer-title">
      <div className="section-heading">
        <h2 id="explorer-title">RAG Explorer</h2>
        {trace && <span>{trace.mode === "enhanced" ? "Enhanced" : "Basic"} · Top-{trace.topK}</span>}
      </div>
      {trace ? <div className="trace-body">
        <div><h3>검색 질의</h3><blockquote>{trace.query}</blockquote></div>
        {trace.enhanced && <div className="enhanced-trace">
          <h3>Enhanced 필터와 재정렬</h3>
          <p>필터 전 {trace.enhanced.beforeFilter}건 → 필터 후 {trace.enhanced.afterFilter}건 · 벡터 후보 {trace.enhanced.reranked.length}건</p>
          <p>의미 {Math.round(trace.enhanced.options.semanticWeight * 100)}% · 재료 {Math.round((1 - trace.enhanced.options.semanticWeight) * 100)}%</p>
          <p>표준 재료 {trace.enhanced.input.pantry.join(", ")} · 제외 {trace.enhanced.input.excluded.join(", ") || "없음"}</p>
          {trace.enhanced.reranked.length > 0 && <div className="score-scroll" tabIndex={0} aria-label="재정렬 점수 표">
            <table className="score-table">
              <thead><tr><th scope="col">레시피</th><th scope="col">벡터 → 최종</th><th scope="col">코사인</th><th scope="col">의미</th><th scope="col">재료</th><th scope="col">최종 점수</th></tr></thead>
              <tbody>{trace.enhanced.reranked.map(candidate => <tr key={candidate.id}>
                <th scope="row">{candidate.name}<small>ID {candidate.id}</small></th>
                <td>{candidate.vectorRank} → {candidate.rerankedRank}</td>
                <td>{candidate.cosine_similarity.toFixed(3)}</td>
                <td>{candidate.semanticScore.toFixed(3)}</td>
                <td>{candidate.ingredientMatch.toFixed(3)} ({candidate.matchedIngredients}/{candidate.requiredIngredients})</td>
                <td>{candidate.finalScore.toFixed(3)}</td>
              </tr>)}</tbody>
            </table>
          </div>}
        </div>}
        <div>
          <h3>{trace.enhanced ? "재정렬 상위 후보 · 코사인 유사도" : "검색 후보 · 코사인 유사도"}</h3>
          {!trace.candidates.length ? <p className="muted">검색된 후보가 없습니다.</p> : (
            <ol className="trace-candidates">{trace.candidates.map(candidate => (
              <li key={candidate.id}>
                <div><strong>{candidate.name}</strong><small>ID {candidate.id} · {candidate.minutes}분</small></div>
                <span className="score" title="코사인 유사도">{candidate.cosine_similarity.toFixed(3)}</span>
                {trace.selectedIds.includes(candidate.id) && <span className="chip selected">선택</span>}
              </li>
            ))}</ol>
          )}
        </div>
        <p><strong>최종 선택 ID</strong> · {trace.selectedIds.join(", ") || "없음"}</p>
        {trace.llmInput ? <details className="llm-details">
          <summary>LLM에 전달한 레시피 정보</summary>
          <pre>{JSON.stringify(trace.llmInput, null, 2)}</pre>
        </details> : <p className="muted">필수 조건을 통과한 후보가 없어 LLM 호출을 생략했습니다.</p>}
      </div> : <p className="muted">추천을 실행하면 검색 질의, 후보의 코사인 유사도, 모델에 전달한 정보와 최종 선택 ID를 볼 수 있습니다.</p>}
    </section>
  );
}

export default function RecipeForm() {
  const [ingredients, setIngredients] = useState<string[]>([]);
  const [draft, setDraft] = useState("");
  const [minutes, setMinutes] = useState(30);
  const [skill, setSkill] = useState<RecipeRequest["skill"]>("중급");
  const [mode, setMode] = useState<RagMode>("basic");
  const [semanticWeight, setSemanticWeight] = useState<number>(ENHANCED_DEFAULTS.semanticWeight);
  const [excluded, setExcluded] = useState("");
  const [corrections, setCorrections] = useState<Record<string, string>>({});
  const [result, setResult] = useState<RecommendationResponse>();
  const [activeRecipe, setActiveRecipe] = useState<RecommendedRecipe>();
  const [error, setError] = useState("");
  const [apiError, setApiError] = useState("");
  const [pending, setPending] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const resultsRef = useRef<HTMLElement>(null);
  const currentMappings = mode === "enhanced" ? ingredientMappings(
    [mergeIngredients(ingredients, draft).join(", "), excluded].join(", "),
  ) : [];

  function updateIngredients(next: string[]) {
    if (next.join(", ").length > 500) {
      setError("보유 재료는 총 500자 이내로 입력해 주세요.");
      return false;
    }
    setIngredients(next);
    setError("");
    return true;
  }

  function addDraft() {
    if (updateIngredients(mergeIngredients(ingredients, draft))) setDraft("");
    inputRef.current?.focus();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const next = mergeIngredients(ingredients, draft);
    if (!next.length) {
      setError("보유 재료를 하나 이상 추가해 주세요.");
      inputRef.current?.focus();
      return;
    }
    if (!updateIngredients(next)) return;

    const fields = new FormData(event.currentTarget);
    const confirmations = currentMappings.filter(term => term.status === "unconfirmed").map(({ term }) => ({
      term, english: corrections[term]?.trim() ?? "",
    }));
    if (confirmations.some(({ term, english }) => ingredientMappings(term, [{ term, english }])[0]?.standard === null)) {
      setError("확인이 필요한 재료의 표준 영어 이름을 입력해 주세요.");
      return;
    }
    const payload: RecipeRequest = {
      ingredients: next.join(", "), minutes, skill,
      preferences: String(fields.get("preferences") ?? ""),
      excluded: String(fields.get("excluded") ?? ""),
    };
    setDraft("");
    setResult(undefined);
    setApiError("");
    setPending(true);
    requestAnimationFrame(() => resultsRef.current?.scrollIntoView({ block: "start" }));
    try {
      const response = await fetch("/api/recommend", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...payload, mode,
          ...(mode === "enhanced" && { candidateLimit: Number(fields.get("candidateLimit")), semanticWeight, corrections: confirmations }),
        }),
      });
      const data = await response.json();
      if (!response.ok) {
        const message = typeof data.error === "string" ? data.error : "추천을 불러오지 못했습니다.";
        setApiError(typeof data.requestId === "string" ? `${message} (요청 ID ${data.requestId})` : message);
        return;
      }
      setResult(data);
    } catch {
      setApiError("추천을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.");
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <section className="pantry" id="pantry" aria-labelledby="pantry-title">
        <div className="section-heading">
          <div><h2 id="pantry-title">내 냉장고</h2><p>있는 재료를 담고, 오늘의 조리 조건을 골라보세요.</p></div>
        </div>
        <form onSubmit={submit}>
          <fieldset disabled={pending} className="pantry-fields">
            <div className="ingredient-panel">
              <label className="field-label" htmlFor="pantry-input">보유 재료</label>
              <div className="ingredient-entry">
                <input id="pantry-input" ref={inputRef} value={draft} maxLength={500} aria-describedby="ingredient-hint"
                  placeholder="예: 달걀, 올리브유"
                  onChange={event => { setDraft(event.target.value); setError(""); }}
                  onKeyDown={event => {
                    if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                      event.preventDefault();
                      addDraft();
                    }
                  }} />
                <button type="button" onClick={addDraft} className="add-button"><span aria-hidden="true">＋</span> 추가</button>
              </div>
              <p id="ingredient-hint" className="field-hint">쉼표로 여러 재료를 입력할 수 있어요.</p>
              {ingredients.length > 0 && <ul className="ingredient-tags" aria-label="추가한 보유 재료">
                {ingredients.map(item => <li className="tag" key={item}>
                  <span>{item}</span>
                  <button type="button" aria-label={`${item} 삭제`}
                    onClick={() => updateIngredients(ingredients.filter(ingredient => ingredient !== item))}>×</button>
                </li>)}
              </ul>}
              <div className="quick-picks">
                <p className="field-label">자주 쓰는 재료</p>
                <div className="chip-list">
                  {QUICK_INGREDIENTS.map(item => {
                    const selected = ingredients.some(ingredient => ingredientKey(ingredient) === ingredientKey(item));
                    return <button type="button" aria-pressed={selected} key={item} className={`chip${selected ? " selected" : ""}`}
                      onClick={() => updateIngredients(selected
                        ? ingredients.filter(ingredient => ingredientKey(ingredient) !== ingredientKey(item))
                        : mergeIngredients(ingredients, item))}>
                      <span aria-hidden="true">{selected ? "✓" : "+"}</span> {item}
                    </button>;
                  })}
                </div>
              </div>
            </div>
            <div className="conditions">
              <fieldset className="selection"><legend className="field-label">조리 시간</legend>
                <div className="segments">
                  {TIMES.map(time => <label key={time}>
                    <input type="radio" name="minutes" value={time} checked={minutes === time} onChange={() => setMinutes(time)} />
                    <span>{time}분</span>
                  </label>)}
                </div>
              </fieldset>
              <fieldset className="selection"><legend className="field-label">선호 난이도</legend>
                <div className="segments">
                  {skillLevels.map(level => <label key={level}>
                    <input type="radio" name="skill" value={level} checked={skill === level} onChange={() => setSkill(level)} />
                    <span>{level}</span>
                  </label>)}
                </div>
              </fieldset>
              <label className="text-field">취향 <input name="preferences" maxLength={500} placeholder="예: 바삭한 감자 구이" /></label>
              <label className="text-field">제외 재료 <input name="excluded" maxLength={500} value={excluded} onChange={event => setExcluded(event.target.value)} placeholder="쉼표로 구분 · 예: 간장, 새우" /></label>
              <fieldset className="selection"><legend className="field-label">검색 모드</legend>
                <div className="segments">
                  {(["basic", "enhanced"] as const).map(option => <label key={option}>
                    <input type="radio" name="mode" value={option} checked={mode === option} onChange={() => { setMode(option); setError(""); }} />
                    <span>{option === "basic" ? "Basic" : "Enhanced"}</span>
                  </label>)}
                </div>
              </fieldset>
              {mode === "enhanced" && <>
                {currentMappings.length > 0 && <div className="mapping-panel">
                  <p className="field-label">표준 재료명</p>
                  <ul className="mapping-list">{currentMappings.map(({ term, standard }) => <li key={term}>
                    {standard ? <span>{term === standard ? standard : `${term} → ${standard}`}</span> :
                      <label className="text-field">{term} · 확인 필요
                        <input value={corrections[term] ?? ""} onChange={event => {
                          const english = event.target.value;
                          setCorrections(previous => ({ ...previous, [term]: english }));
                        }} maxLength={80} placeholder="표준 영어 이름 입력" required />
                      </label>}
                  </li>)}</ul>
                </div>}
                <details className="enhanced-settings">
                  <summary>Enhanced 검색 설정</summary>
                  <label className="text-field">벡터 후보 수 <input type="number" name="candidateLimit" min={5} max={100} step={1} defaultValue={ENHANCED_DEFAULTS.candidateLimit} required /></label>
                  <label className="field-label">의미 {Math.round(semanticWeight * 100)}% · 재료 {100 - Math.round(semanticWeight * 100)}%
                    <input type="range" aria-label="의미 점수 가중치" min={0} max={100} value={Math.round(semanticWeight * 100)}
                      onChange={event => setSemanticWeight(Number(event.target.value) / 100)} />
                  </label>
                </details>
              </>}
              <button type="submit" className="recommend-button">
                <span>{pending ? "레시피 찾는 중…" : "레시피 추천받기"}</span><span aria-hidden="true">↗</span>
              </button>
            </div>
          </fieldset>
          {error && <p id="form-error" role="alert" className="form-error">{error}</p>}
        </form>
      </section>

      <section className="results" aria-labelledby="results-title" ref={resultsRef}>
        <div className="section-heading"><h2 id="results-title">오늘의 추천</h2>{result && <span>{result.recommendations.length}개 레시피</span>}</div>
        {apiError ? <p role="alert" className="form-error">{apiError}</p> : <div role="status" className={!result || !result.recommendations.length ? "result-status" : "sr-only"}>
          {pending ? <><span className="spinner" aria-hidden="true" /> 보유 재료에 어울리는 레시피를 찾고 있어요.</>
            : result ? result.message : error ? "재료와 조건을 확인한 뒤 다시 시도해 주세요."
            : "보유 재료를 추가하고 추천을 실행해 보세요."}
        </div>}
        {result && <>
          {result.recommendations.length > 0 && <div className="recipe-grid">
            {result.recommendations.map(recipe => (
              <article className="recipe-card" key={recipe.id}>
                <RecipeMeta recipe={recipe} />
                <h3>{recipe.name}</h3>
                <p className="recipe-reason">{recipe.reason}</p>
                <dl className="ingredient-summary">
                  <div><dt>보유</dt><dd>{recipe.availableIngredients.join(", ") || "확인된 재료 없음"}</dd></div>
                  <div><dt>부족</dt><dd>{recipe.missingIngredients.join(", ") || "없음"}</dd></div>
                </dl>
                <button type="button" className="detail-button" aria-label={`${recipe.name} 상세보기`} onClick={() => setActiveRecipe(recipe)}>
                  상세보기 <span aria-hidden="true">↗</span>
                </button>
              </article>
            ))}
          </div>}
          <p className="allergy-note">{result.notice}</p>
        </>}
      </section>

      <Explorer trace={result?.trace} />
      {activeRecipe && <RecipeDetail recipe={activeRecipe} onClose={() => setActiveRecipe(undefined)} />}
    </>
  );
}
