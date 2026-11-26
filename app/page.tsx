import RecipeForm from "./recipe-form";

export default function Home() {
  return (
    <>
      <header className="masthead">
        <div className="shell masthead-inner">
          <a className="wordmark" href="#home"><span aria-hidden="true">✳</span> Fridge</a>
          <nav aria-label="주 메뉴">
            <a href="#pantry">레시피 찾기</a>
            <a href="#explorer">RAG Explorer <span aria-hidden="true">↗</span></a>
            <a href="/lab">Experiment Lab <span aria-hidden="true">↗</span></a>
          </nav>
        </div>
      </header>
      <main id="home" className="shell">
        <section className="hero" aria-labelledby="hero-title">
          <div className="hero-copy">
            <p className="hero-source">Food.com 레시피 기반</p>
            <h1 id="hero-title">What’s in My<br /><em>Fridge?</em></h1>
            <p className="hero-intro">냉장고에 있는 재료로 오늘의 메뉴를 찾아보세요.</p>
            <a className="hero-link" href="#pantry">재료 넣기 <span aria-hidden="true">↓</span></a>
          </div>
          <div className="hero-photo" role="img" aria-label="크림색 식탁에 놓인 토마토와 바질, 달걀, 마늘" />
        </section>
        <RecipeForm />
      </main>
    </>
  );
}
