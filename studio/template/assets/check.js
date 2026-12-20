for(const choice of document.querySelectorAll('button[data-feedback]')){
  choice.addEventListener('click',()=>{
    const group=choice.closest('section')
    for(const button of group.querySelectorAll('button[data-feedback]')){
      button.setAttribute('aria-pressed',String(button===choice))
    }
    group.querySelector('output').textContent=choice.dataset.feedback
  })
}
