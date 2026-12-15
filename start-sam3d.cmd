@echo off
setlocal
rem Run in the existing Python environment on the extraction computer.
rem Drag the folder that contains motion_extractor onto this script.
set "ROOT=%~f1"
if not defined ROOT if exist "%~dp0motion_extractor\" set "ROOT=%~dp0."
if not defined ROOT if exist "%~dp0..\motion_extractor\" set "ROOT=%~dp0.."
if not defined ROOT set /p "ROOT=SAM3D project folder (contains motion_extractor): "
if not defined ROOT goto missing
set "ROOT=%ROOT:"=%"
if not exist "%ROOT%\motion_extractor\" goto missing
if exist "%ROOT%\.venv\Scripts\python.exe" (
  set "PYTHON_EXE=%ROOT%\.venv\Scripts\python.exe"
) else (
  set "PYTHON_EXE=python"
)
echo Open http://127.0.0.1:8064/ on this PC once the service starts.
echo Keep this window open. Press Ctrl+C to stop.
"%PYTHON_EXE%" "%~dp0server\motion_server.py" --mode sam3d --project "%ROOT%\." --port 8064
if errorlevel 1 pause
exit /b
:missing
echo Please drop your original SAM3D project folder onto this script.
pause
exit /b 1
