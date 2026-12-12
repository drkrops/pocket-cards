#!/bin/zsh
cd -- "${0:A:h}"
python3 serve.py
result=$?
if (( result != 0 )); then
  echo "Нажми Enter, чтобы закрыть окно."
  read
fi
