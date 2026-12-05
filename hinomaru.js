const words = [

  "apple",
  "banana",
  "orange",
  "keyboard",
  "computer",
  "javascript",
  "python",
  "coding",
  "hello",
  "world",
  "mouse",
  "screen",
  "internet",
  "program",
  "game",
  "typing",
  "school",
  "friend",
  "music",
  "movie"

];


const wordElement =
  document.getElementById("word");


const correctElement =
  document.getElementById("correct");


const missElement =
  document.getElementById("miss");


const language =
  document.getElementById("language");


let currentWord = "";

let currentIndex = 0;

let correct = 0;

let miss = 0;



// 文字の表示を更新

function updateWord(){

  let html = "";


  for(let i = 0; i < currentWord.length; i++){

    if(i < currentIndex){

      html +=
        `<span class="typed">${currentWord[i]}</span>`;

    }

    else if(i === currentIndex){

      html +=
        `<span class="current">${currentWord[i]}</span>`;

    }

    else{

      html +=
        `<span class="remaining">${currentWord[i]}</span>`;

    }

  }


  wordElement.innerHTML = html;

}



// 次の単語

function nextWord(){

  const random =
    Math.floor(Math.random() * words.length);


  currentWord =
    words[random];


  currentIndex = 0;


  updateWord();

}



// キーボードを光らせる

function lightKey(key){

  const element =
    document.querySelector(
      `.key[data-key="${key}"]`
    );


  if(!element){

    return;

  }


  element.classList.add("active");


  setTimeout(function(){

    element.classList.remove("active");

  },100);

}



// 物理キーボードと画面キーボードで共通の入力判定

function inputKey(key){


    if(!/^[a-z]$/.test(key)){

      return;

    }


    lightKey(key);


    const answer =
      currentWord[currentIndex];



    // 正解

    if(key === answer){

      correct++;

      currentIndex++;


      correctElement.textContent =
        correct;


      updateWord();



      // 単語を全部入力

      if(currentIndex >= currentWord.length){

        setTimeout(function(){

          nextWord();

        },200);

      }

    }



    // 不正解

    else{

      miss++;


      missElement.textContent =
        miss;


      const element =
        document.querySelector(
          `.key[data-key="${key}"]`
        );


      if(element){

        element.classList.add("miss");


        setTimeout(function(){

          element.classList.remove("miss");

        },150);

      }

    }

}

// Keep shortcuts, IME composition and form controls independent of practice input.
function handleTypingKeydown(event){
  if(event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return;
  if(event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])')) return;
  const key = event.key.toLowerCase();
  if(!/^[a-z]$/.test(key)) return;
  event.preventDefault();
  inputKey(key);
}
document.addEventListener("keydown", handleTypingKeydown);

document.querySelectorAll(".keyboard .key").forEach(function(element){
  element.addEventListener("click", function(){
    inputKey(element.dataset.key);
  });
});






// 最初の単語// 現在のページの言語を選択状態にする

const currentLanguage =
  document.body.dataset.lang;

if (language && currentLanguage) {

  const languageUrls = {
    ja: "https://yuushou-dct.github.io/",
    en: "https://yuushou-dct.github.io/en/",
    zh: "https://yuushou-dct.github.io/zh/",
    es: "https://yuushou-dct.github.io/es/",
    fr: "https://yuushou-dct.github.io/fr/",
    de: "https://yuushou-dct.github.io/de/",
    it: "https://yuushou-dct.github.io/it/",
    pt: "https://yuushou-dct.github.io/pt/"
  };

  if (languageUrls[currentLanguage]) {
    language.value = languageUrls[currentLanguage];
  }

}

nextWord();
