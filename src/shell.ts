import {$,action,icon,identityNotice} from './ui.ts'
import {tr,isEnglish} from './i18n.ts'

// Keep both map canvases, the running game, and any open audio context mounted.
export const shell=`
  <section id="hub">
    <header id="topbar"></header>
    <div id="geography">
      <canvas id="base-map" aria-hidden="true"></canvas>
      <canvas id="markers"></canvas>
      <div id="shade"></div>
      <div id="hover-map" class="glass" hidden></div>
      <div id="selected-marker"><button data-do="stations"></button></div>
      <div id="panel-anchor">
        <button id="search" class="glass" data-do="search"></button>
        <article class="glass" id="card"></article>
        <button id="expand" data-do="expand" class="glass" hidden></button>
      </div>
      <div id="map-flags">
        <button id="positions" class="glass" data-do="trains"></button>
        <button class="glass" data-do="layers">${icon('Layers',18)}</button>
        <div id="layers" class="glass" hidden></div>
      </div>
      <div id="map-zoom"></div>
      <div id="scale"></div>
      <div id="map-footer"><a target="_blank" rel="noreferrer" href="https://openfreemap.org/">OpenFreeMap</a> · <a target="_blank" rel="noreferrer" href="https://openmaptiles.org/">© OpenMapTiles</a> · <a target="_blank" rel="noreferrer" href="https://www.openstreetmap.org/copyright">© OpenStreetMap</a> <button data-do="credits"></button></div>
      <div id="railbar" class="glass"></div>
      <div id="map-key"></div>
    </div>
  </section>
  <section id="game" hidden></section>
  <div id="loading" hidden><div class="loader"><img width="46" src="/mark.svg" alt=""><strong id="preparing"></strong><span id="loading-message"></span><div><i></i></div><button data-do="cancel-load"></button></div></div>
  <dialog id="modal" class="glass" aria-labelledby="dialog-title">
    <div class="dialog-head"><h2 id="dialog-title"></h2></div>
    <div id="dialog-content"></div>
  </dialog>
  <div id="toast" class="glass" role="status" hidden></div>`

export function renderChrome(onMap=false){
  $('#hub').setAttribute('aria-label',tr('東京の地下鉄 路線マップ','Tokyo subway network map'))
  $('#markers').setAttribute('aria-label',tr('東京の地下鉄路線図。駅・列車をクリックして選択できます。','Tokyo subway map. Select a station or train.'))
  $('#topbar').innerHTML=`
    <div class="brand"><img src="/mark.svg" width="37" height="37" alt=""><div><b>TOKYO SUBWAY</b><span>SIMULATOR</span></div>
      <div class="identity-notice">${identityNotice()}</div>
    </div>
    <nav aria-label="${tr('メイン','Main')}">
      <button id="continue" data-do="continue" aria-label="${tr('走行に戻る','Return to train')}" ${onMap?'':'hidden'}>${icon('Play',15)}<b>${tr('走行に戻る','Resume')}</b><strong>${tr('戻る','Back')}</strong></button>
      <button data-do="map-home" class="current">${icon('MapIcon',17)}<span>${tr('路線マップ','Network map')}</span></button>
      <button data-do="status" aria-label="${tr('運行状況','Service status')}">${icon('Activity',19)}<span>${tr('運行状況','Service status')}</span><i id="service-alert" hidden></i></button>
    </nav>
    <div class="tools">
      <button id="online" data-do="status"><i></i><span>${tr('接続中','Connecting')}</span></button>
      <div class="tokyo-time"><time id="jst"></time><span>JST</span></div>
      <div class="languages" role="group" aria-label="${tr('表示言語','Language')}">
        <button lang="ja" data-lang="ja" aria-label="日本語" aria-pressed="${!isEnglish()}">日本語</button>
        <button lang="en" data-lang="en" aria-label="English" aria-pressed="${isEnglish()}">EN</button>
      </div>
      <div class="toolset">
        ${action('ranking','Trophy',tr('ランキング','Leaderboard'),19)}
        ${action('pad','Smartphone',tr('スマホをコントローラーにする','Use phone as controller'),19)}
        ${action('sound','Volume2',tr('サウンド切り替え（M）','Toggle sound (M)'),19,'sound')}
        ${action('settings','Settings',tr('設定','Settings'),19)}
        ${action('help','CircleHelp',tr('遊び方と操作','How to play'),20)}
        ${action('full','Fullscreen',tr('全画面（F）','Full screen (F)'),19,'full')}
      </div>
    </div>`
  $('#search').innerHTML=`${icon('Search',18)}<span>${tr('駅名・路線名を検索','Find a station or line')}</span><kbd>/</kbd>`
  $('#positions').innerHTML=`${icon('TrainFront',17)}<b>${tr('列車一覧','Train list')}</b><span id="live-count"></span>${icon('ChevronRight',15)}`
  const layers=$('[data-do=layers]')
  layers.title=tr('地図の表示','Map layers')
  layers.setAttribute('aria-label',layers.title)
  $('#map-zoom').innerHTML=`
    <div class="glass">${action('locate','LocateFixed',tr('選択位置へ移動','Center on selection'),19)}${action('fit','Scan',tr('全路線を表示','Show all lines'),19)}</div>
    <div class="glass">${action('in','Plus',tr('拡大','Zoom in'),21)}${action('out','Minus',tr('縮小','Zoom out'),21)}</div>`
  $('#map-footer [data-do=credits]').textContent=tr('データ出典','Credits')
  $('#railbar').setAttribute('aria-label',tr('路線切り替え','Choose a line'))
  $('#map-key').innerHTML=`<span><b class="tri live"></b>${tr('実位置を補間','Live (interpolated)')} <em id="number-live"></em></span><span><b class="tri"></b>${tr('推定列車','Estimated')} <em id="number-model"></em></span>`
  $('#loading-message').textContent=tr('車両を準備中','Preparing train')
  $('[data-do=cancel-load]').textContent=tr('キャンセル','Cancel')
  $('.dialog-head [data-do=dismiss]')?.remove()
  $('.dialog-head').insertAdjacentHTML('beforeend',action('dismiss','X',tr('閉じる','Close'),21))
}
