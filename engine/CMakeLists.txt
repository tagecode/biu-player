cmake_minimum_required(VERSION 3.20)
project(BiuAudioEngine VERSION 0.1.0 LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

option(BIU_BUILD_TESTS "Build BiuPlayer audio engine tests" ON)

include(GNUInstallDirs)

find_package(Threads REQUIRED)
find_package(PkgConfig REQUIRED)
pkg_check_modules(FFMPEG REQUIRED IMPORTED_TARGET
  libavformat
  libavcodec
  libavutil
  libswresample
)

# ---------------------------------------------------------------------------
# Engine library (decoder, output backends, transport core, JSON-RPC engine)
# ---------------------------------------------------------------------------
add_library(biu_engine STATIC
  src/decoder.cpp
  src/engine.cpp
  src/miniaudio_output.cpp
  src/null_output.cpp
  src/protocol.cpp
)

target_include_directories(biu_engine
  PUBLIC
    ${CMAKE_CURRENT_SOURCE_DIR}/src
)
target_include_directories(biu_engine SYSTEM
  PUBLIC
    ${CMAKE_CURRENT_SOURCE_DIR}/third_party
  PRIVATE
    ${CMAKE_CURRENT_SOURCE_DIR}/third_party/miniaudio
)

target_compile_definitions(biu_engine
  PRIVATE
    BIU_ENGINE_VERSION="${PROJECT_VERSION}"
)

if(MSVC)
  target_compile_options(biu_engine PRIVATE /W4)
  target_compile_definitions(biu_engine PRIVATE _CRT_SECURE_NO_WARNINGS NOMINMAX)
else()
  target_compile_options(biu_engine PRIVATE -Wall -Wextra -Wpedantic)
endif()

target_link_libraries(biu_engine
  PUBLIC
    PkgConfig::FFMPEG
    Threads::Threads
)

if(APPLE)
  # Required by the vendored miniaudio CoreAudio backend.
  find_library(BIU_CORE_FOUNDATION CoreFoundation REQUIRED)
  find_library(BIU_CORE_AUDIO CoreAudio REQUIRED)
  find_library(BIU_AUDIO_TOOLBOX AudioToolbox REQUIRED)
  target_link_libraries(biu_engine PUBLIC
    ${BIU_CORE_FOUNDATION}
    ${BIU_CORE_AUDIO}
    ${BIU_AUDIO_TOOLBOX}
  )
elseif(WIN32)
  # miniaudio's Windows backends (WASAPI/DirectSound/WinMM) call the Win32/COM
  # audio APIs directly. MinGW does not get the MSVC default-library set.
  target_link_libraries(biu_engine PUBLIC ole32 winmm dsound avrt)
elseif(UNIX)
  # miniaudio dlopen()s backends (PulseAudio, ALSA, JACK, ...) and uses pthreads.
  target_link_libraries(biu_engine PUBLIC ${CMAKE_DL_LIBS} m)
endif()

# ---------------------------------------------------------------------------
# Executable
# ---------------------------------------------------------------------------
add_executable(biu-audio-engine src/main.cpp)
target_link_libraries(biu-audio-engine PRIVATE biu_engine)
if(MSVC)
  target_compile_options(biu-audio-engine PRIVATE /W4)
else()
  target_compile_options(biu-audio-engine PRIVATE -Wall -Wextra -Wpedantic)
endif()
set_target_properties(biu-audio-engine PROPERTIES
  RUNTIME_OUTPUT_DIRECTORY "${CMAKE_BINARY_DIR}"
)
if(MINGW)
  # The release asset is a standalone executable; avoid shipping libstdc++,
  # libgcc and libwinpthread DLLs beside it.
  target_link_options(biu-audio-engine PRIVATE -static -static-libgcc -static-libstdc++)
endif()

install(TARGETS biu-audio-engine RUNTIME DESTINATION ${CMAKE_INSTALL_BINDIR})

# ---------------------------------------------------------------------------
# Tests (CTest)
# ---------------------------------------------------------------------------
if(BIU_BUILD_TESTS)
  include(CTest)

  if(BUILD_TESTING)
    add_executable(test_decoder tests/test_decoder.cpp)
    target_link_libraries(test_decoder PRIVATE biu_engine)
    if(MSVC)
      target_compile_options(test_decoder PRIVATE /W4)
    else()
      target_compile_options(test_decoder PRIVATE -Wall -Wextra -Wpedantic)
    endif()
    add_test(NAME decoder_unit COMMAND test_decoder)
    set_tests_properties(decoder_unit PROPERTIES
      ENVIRONMENT "BIU_AUDIO_LOG=warn"
      TIMEOUT 120
    )

    find_package(Python3 COMPONENTS Interpreter QUIET)
    if(Python3_Interpreter_FOUND)
      set(BIU_E2E_ARGS --engine "$<TARGET_FILE:biu-audio-engine>")
      find_program(BIU_FFMPEG_CLI NAMES ffmpeg)
      if(BIU_FFMPEG_CLI)
        list(APPEND BIU_E2E_ARGS --ffmpeg "${BIU_FFMPEG_CLI}")
      endif()
      add_test(
        NAME e2e_smoke
        COMMAND ${Python3_EXECUTABLE} ${CMAKE_CURRENT_SOURCE_DIR}/tests/e2e/smoke_test.py ${BIU_E2E_ARGS}
      )
      set_tests_properties(e2e_smoke PROPERTIES
        ENVIRONMENT "BIU_AUDIO_NULL=1;BIU_AUDIO_LOG=info"
        TIMEOUT 300
        RUN_SERIAL TRUE
      )
    else()
      message(STATUS "Python3 interpreter not found; e2e_smoke test is skipped")
    endif()
  endif()
endif()
