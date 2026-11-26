"use client";

import { useState, type FormEvent } from "react";
import { LAB_CONTEXT_WINDOW, LAB_MAX_OUTPUT, LAB_MODEL, LAB_MODES, LAB_PRICING, type LabResult, type LabRun } from "../../lib/lab-types";
import { ENHANCED_DEFAULTS, skillLevels } from "../../lib/recipe-types";

const number = (value: number) => value.toLocaleString("ko-KR");
const duration = (value: number | null) => value === null ? "—" : `${(value / 1000).toFixed(2)}초`;

function Comparison({ result }: { result: LabResult }) {
  return (
    <section className="lab-results" aria-labelledby="comparison-title">
      <div className="section-heading">
        <div><h2 id="comparison-title">실험 결과 비교</h2><p>{number(result.corpus)}건 · {result.model} · 집합 검증 {duration(result.corpusCheckMs)}</p></div>
      </div>
      <div className="score-scroll" tabIndex={0} aria-label="실험 결과 비교 표">
        <table className="score-table lab-table">
          <thead><tr>
            <th scope="col">모드</th><th scope="col">추천</th><th scope="col">보유 일치</th><th scope="col">필수 조건</th>
            <th scope="col">원본 근거</th><th scope="col">입력 / 출력</th><th scope="col">임베딩</th>
            <th scope="col">검색 / 전체</th><th scope="col">예상 비용</th>
          </tr></thead>
          <tbody>{result.runs.map(run => {
            const evaluations = run.recipes.map(recipe => recipe.evaluation);
            const count = evaluations.length;
            const matched = evaluations.reduce((sum, value) => sum + value.matched, 0);
            const needed = evaluations.reduce((sum, value) => sum + value.needed, 0);
            const passed = evaluations.filter(value => value.timePass && value.excludedMatches.length === 0).length;
            const grounded = evaluations.filter(value => value.evidence === "match").length;
            return <tr key={run.mode}>
              <th scope="row">{run.mode} · {LAB_MODES[run.mode]}</th>
              <td>{run.error ? "실패" : count}</td>
              <td>{needed ? `${matched}/${needed}` : "—"}</td>
              <td>{count ? `${passed}/${count}` : "—"}</td>
              <td>{run.mode === "A" ? "해당 없음" : count ? `${grounded}/${count}` : "—"}</td>
              <td>{run.usage ? `${number(run.usage.input)} / ${number(run.usage.output)}` : "—"}</td>
              <td>{run.usage ? number(run.usage.embedding) : "—"}</td>
              <td>{duration(run.searchMs)} / {duration(run.totalMs)}</td>
              <td>{run.usd === null ? "—" : `$${run.usd.toFixed(6)}`}</td>
            </tr>;
          })}</tbody>
        </table>
      </div>
      <p className="muted lab-note">필수 조건은 시간과 표준화된 제외 재료 표기만 검사합니다. 복합 재료·동의어 누락 가능성이 있으며 알레르기 안전을 보장하지 않습니다. 검색 시간에는 질의 임베딩을 포함합니다. B는 전체 레시피 조회 시간을 표시합니다.</p>
      <div className="lab-run-grid">{result.runs.map(run => <Run key={run.mode} run={run} />)}</div>
    </section>
  );
}

function Run({ run }: { run: LabRun }) {
  return (
    <article className="recipe-card lab-run">
      <h3>{run.mode} · {LAB_MODES[run.mode]}</h3>
      {run.error && <p role="alert" className="form-error">{run.error}</p>}
      {run.mode === "B" && run.estimatedContextTokens !== null && <p className="muted">
        Full Context 사전 추정 {number(run.estimatedContextTokens)} / {number(LAB_CONTEXT_WINDOW)}토큰 · 출력 예산 {number(LAB_MAX_OUTPUT)}토큰
      </p>}
      {run.usage && <p className="muted">캐시 입력 {number(run.usage.cached)}토큰</p>}
      {!run.error && !run.recipes.length && <p className="muted">추천 없음</p>}
      {run.recipes.map((recipe, index) => {
        const { evaluation } = recipe;
        return <section className="lab-recipe" key={index}>
          <h4>{recipe.name}</h4>
          <p>{recipe.minutes}분 · {recipe.reason}</p>
          <p>보유 일치 {evaluation.matched}/{evaluation.needed} · 시간 {evaluation.timePass ? "충족" : "초과"} · 제외 재료 {evaluation.excludedMatches.length ? `검출: ${evaluation.excludedMatches.join(", ")}` : "표기 미검출"}</p>
          {run.mode === "A" ? <p>생성 레시피 자체 검사 · 비교 DB 동일 이름 {evaluation.sampleNameMatch ? "있음" : "없음"} · 원본 근거 평가 대상 아님</p> : <p>
            원본 근거 {evaluation.evidence === "match" ? "일치" : evaluation.evidence === "missing" ? "후보에서 확인 불가" : `불일치: ${evaluation.mismatches.join(", ")}`}
            {recipe.sourceId !== null && ` · ID ${recipe.sourceId}`}
          </p>}
          <details><summary>재료와 조리 단계</summary>
            <p>{recipe.ingredients.join(", ")}</p>
            <ol className="step-list">{recipe.steps.map((step, stepIndex) => <li key={stepIndex}>{step}</li>)}</ol>
          </details>
        </section>;
      })}
      {run.candidates.length > 0 && <details className="llm-details">
        <summary>{run.mode === "B" ? "전체 컨텍스트" : "검색 후보"} {number(run.candidates.length)}건 · 전달 {number(run.passedToModel.length)}건</summary>
        <ol className="trace-candidates">{run.candidates.map(candidate => <li key={candidate.id}>
          <div><strong>{candidate.name}</strong><small>ID {candidate.id} {run.passedToModel.includes(candidate.id) && "· LLM 전달"}</small></div>
          {candidate.cosine !== null && <span>코사인 {candidate.cosine.toFixed(3)}</span>}
          {candidate.score !== undefined && <span>최종 {candidate.score.toFixed(3)}</span>}
        </li>)}</ol>
      </details>}
    </article>
  );
}

export default function ExperimentForm() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<LabResult>();
  const [corpus, setCorpus] = useState(30);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const query = {
      ingredients: fields.get("ingredients"), minutes: Number(fields.get("minutes")), skill: fields.get("skill"),
      preferences: fields.get("preferences"), excluded: fields.get("excluded"),
    };
    setError("");
    setPending(true);
    setResult(undefined);
    try {
      const response = await fetch("/api/experiments", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          query, corpus, topK: Number(fields.get("topK")), candidateLimit: Number(fields.get("candidateLimit")),
          semanticWeight: Number(fields.get("semanticWeight")) / 100,
        }),
      });
      const data = await response.json();
      if (!response.ok) {
        setError((data.error ?? "실험을 실행하지 못했습니다.") + (data.terms?.length ? ` (${data.terms.join(", ")})` : ""));
        return;
      }
      setResult(data);
    } catch {
      setError("실험에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.");
    } finally {
      setPending(false);
    }
  }

  return <>
    <form className="pantry lab-form" onSubmit={submit}>
      <fieldset disabled={pending}>
        <div className="lab-controls">
          <div>
            <label className="text-field">보유 재료<input name="ingredients" required maxLength={500} defaultValue="빨간 감자, 올리브유, 마늘, 소금" /></label>
            <div className="lab-pair">
              <label className="text-field">최대 조리 시간 (분)<input name="minutes" type="number" min="1" max="1440" defaultValue="30" required /></label>
              <label className="text-field">선호 난이도<select name="skill" defaultValue="중급">{skillLevels.map(level => <option key={level}>{level}</option>)}</select></label>
            </div>
            <label className="text-field">취향<input name="preferences" maxLength={500} defaultValue="바삭한 감자 구이" /></label>
            <label className="text-field">제외 재료<input name="excluded" maxLength={500} defaultValue="간장" /></label>
          </div>
          <div>
            <label className="text-field">실험 집합<select value={corpus} onChange={event => setCorpus(Number(event.target.value))} name="corpus">
              <option value={30}>공정 비교 · 같은 30건 (A/B/C/D)</option>
              <option value={1000}>확장 실험 · 1,000건 (C/D)</option>
              <option value={5000}>확장 실험 · 5,000건 (C/D)</option>
            </select></label>
            <p className="muted">{corpus === 30 ? "B/C/D는 같은 30개 ID만 사용합니다." : "선택한 집합 전체가 Neon에 적재된 경우에 실행합니다."}</p>
            <div className="lab-pair">
              <label className="text-field">LLM 전달 Top-K (C/D)<input name="topK" type="number" min="1" max="20" defaultValue="5" required /></label>
              <label className="text-field">벡터 후보 수 (D)<input name="candidateLimit" type="number" min="1" max="100" defaultValue={ENHANCED_DEFAULTS.candidateLimit} required /></label>
            </div>
            <label className="text-field">의미 점수 가중치 (D, %)<input name="semanticWeight" type="number" min="0" max="100" defaultValue="60" required /></label>
            <button className="recommend-button" type="submit">{pending ? "실험 실행 중…" : "비교 실행"} <span aria-hidden="true">↗</span></button>
          </div>
        </div>
      </fieldset>
    </form>
    {pending && <p role="status" className="result-status"><span className="spinner" aria-hidden="true" />각 모드의 응답과 사용량을 기다리고 있습니다.</p>}
    {error && <p role="alert" className="form-error">{error}</p>}
    {result && <Comparison result={result} />}
    <aside className="lab-pricing muted">
      공통 설정 {LAB_MODEL} · temperature 0.2 · 최대 출력 {number(LAB_MAX_OUTPUT)}토큰.
      100만 토큰당 USD 입력 ${LAB_PRICING.input.toFixed(2)}, 캐시 입력 ${LAB_PRICING.cached.toFixed(2)}, 출력 ${LAB_PRICING.output.toFixed(2)}, 임베딩 ${LAB_PRICING.embedding.toFixed(2)}.
      비용은 OpenAI 응답의 토큰 사용량 기준이며 Neon 사용료는 별도입니다.
      <p><a href="https://developers.openai.com/api/docs/models/gpt-4.1-mini">생성 단가</a> · <a href="https://developers.openai.com/api/docs/models/text-embedding-3-small">임베딩 단가</a></p>
    </aside>
  </>;
}
