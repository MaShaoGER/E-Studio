@echo off
chcp 65001 >nul
setlocal

set "HERE=%~dp0"
if exist "%HERE%com.legendaryshao.estudio\CSXS\manifest.xml" (
  set "SRC=%HERE%com.legendaryshao.estudio"
) else if exist "%HERE%..\.cache\E-Studio-CEP\CSXS\manifest.xml" (
  set "SRC=%HERE%..\.cache\E-Studio-CEP"
) else (
  echo 未找到 E Studio 扩展目录，请先运行 python ae/build.py 构建。
  pause
  exit /b 1
)

set "DEST=%APPDATA%\Adobe\CEP\extensions\com.legendaryshao.estudio"
if exist "%DEST%" rmdir /s /q "%DEST%"
mkdir "%DEST%" 2>nul
xcopy /e /i /y /q "%SRC%" "%DEST%" >nul

reg add "HKCU\Software\Adobe\CSXS.11" /v PlayerDebugMode /t REG_SZ /d 1 /f >nul
reg add "HKCU\Software\Adobe\CSXS.12" /v PlayerDebugMode /t REG_SZ /d 1 /f >nul

echo 已安装 E Studio 到: %DEST%
echo 已为 CEP 11 / CEP 12 开启 PlayerDebugMode=1。
echo 请重启 After Effects，然后在「窗口 -^> 扩展 -^> E Studio」打开面板。
pause
