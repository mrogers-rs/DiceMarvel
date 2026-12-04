const die = document.getElementById('die');
const button = document.getElementById('roll');

function rollDie(sides = 6) {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return (buf[0] % sides) + 1;
}

button.addEventListener('click', () => {
  die.classList.remove('rolling');
  void die.offsetWidth; // restart animation
  die.classList.add('rolling');
  die.textContent = rollDie();
});
