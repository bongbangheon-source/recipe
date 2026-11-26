import type { Metadata } from "next";
import ExperimentForm from "./experiment-form";

export const metadata: Metadata = { title: "RAG Experiment Lab | What's in My Fridge?" };

export default function LabPage() {
  return (
    <>
      <header className="masthead">
        <div className="shell masthead-inner">
          <a className="wordmark" href="/"><span aria-hidden="true">✳</span> Fridge</a>
          <nav aria-label="주 메뉴"><a href="/">레시피 찾기 <span aria-hidden="true">↗</span></a></nav>
        </div>
      </header>
      <main className="shell lab">
        <header className="lab-intro">
          <h1>RAG <em>Experiment Lab</em></h1>
          <p>같은 요리 조건으로 네 가지 추천 방식을 비교해 보세요.</p>
        </header>
        <ExperimentForm />
      </main>
    </>
  );
}
