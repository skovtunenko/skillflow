@echo off
rem skillflowctl for Windows: the SkillFlow CLI for a person and for an agent; "skillflowctl help" lists the commands.
setlocal
set "SKILLFLOW_PROG=skillflowctl"
set "SKILLFLOW_RUNTIME=node"
call bun --version >nul 2>nul && set SKILLFLOW_RUNTIME=bun --config="%~dp0scripts/bunfig.toml" --no-env-file
%SKILLFLOW_RUNTIME% "%~dp0scripts/skillflow.mjs" %*
exit /b %ERRORLEVEL%
