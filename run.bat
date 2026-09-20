@echo off
chcp 65001 >nul
title Exam Platform - Local Run
echo Starting the local server on port 8934 ...
start "" http://localhost:8934
python -m http.server 8934
pause
