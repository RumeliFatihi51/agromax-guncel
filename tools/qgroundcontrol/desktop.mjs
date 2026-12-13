import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
const checkout = resolve(process.argv[2] || ".");
const staged = new Map();
function edit(path, before, after) {
  const file = resolve(checkout, path);
  const source = staged.get(file) ?? readFileSync(file, "utf8").replace(/\r\n/g, "\n");
  if (source.split(before).length !== 2) throw new Error("Desktop source anchor changed: " + path);
  staged.set(file, source.replace(before, () => after));
}
const configFile = resolve(checkout, ".github/build-config.json");
const config = JSON.parse(readFileSync(configFile, "utf8"));
config.qt.modules += " qtwebengine qtwebchannel";
staged.set(configFile, JSON.stringify(config, null, 2) + "\n");
edit("CMakeLists.txt", "        Graphs\n", "        WebEngineQuick\n        WebChannel\n        Graphs\n");
edit("CMakeLists.txt", "qgc_add_moccache_stats(${CMAKE_PROJECT_NAME})",
  "target_link_libraries(${CMAKE_PROJECT_NAME} PRIVATE Qt6::WebEngineQuick Qt6::WebChannel)\nqgc_add_moccache_stats(${CMAKE_PROJECT_NAME})");
edit("src/main.cc", '#include "Platform.h"', '#include "Platform.h"\n#include <QtWebEngineQuick/qtwebenginequickglobal.h>');
edit("src/main.cc", "    QGCApplication app(argc, argv, args);",
  "    QCoreApplication::setAttribute(Qt::AA_ShareOpenGLContexts);\n    QtWebEngineQuick::initialize();\n    QGCApplication app(argc, argv, args);");
edit("src/QGCApplication.cc", "    QGCCorePlugin::instance()->createRootWindow(_qmlAppEngine);", `    const bool agromaxLocal = qEnvironmentVariable("AGROMAX_DESKTOP_LOCAL") == QStringLiteral("1");
    _qmlAppEngine->rootContext()->setContextProperty(QStringLiteral("agromaxPlatformOrigin"),
        agromaxLocal ? QStringLiteral("http://127.0.0.1:5173") : QStringLiteral("https://agromax-field.vercel.app"));
    QGCCorePlugin::instance()->createRootWindow(_qmlAppEngine);`);
staged.set(resolve(checkout, "src/MainWindow/AgroMaxDesktop.qml"),
  readFileSync(new URL("./AgroMaxDesktop.qml", import.meta.url)));
staged.set(resolve(checkout, "resources/AgroMaxDesktopMark.svg"),
  readFileSync(new URL("../../public/brand/agromax-mark-v1.svg", import.meta.url)));
edit("qgcresources.qrc", '<file alias="AgroMaxLogo.svg">resources/AgroMaxLogo.svg</file>',
  '<file alias="AgroMaxLogo.svg">resources/AgroMaxLogo.svg</file>\n        <file alias="AgroMaxDesktopMark.svg">resources/AgroMaxDesktopMark.svg</file>');
edit("src/CMakeLists.txt", "qt_add_qml_module(QGroundControlModule\n",
  "set_source_files_properties(MainWindow/AgroMaxDesktop.qml PROPERTIES QT_RESOURCE_ALIAS AgroMaxDesktop.qml)\n\nqt_add_qml_module(QGroundControlModule\n");
edit("src/CMakeLists.txt", "        MainWindow/MainWindowSavedState.qml\n",
  "        MainWindow/MainWindowSavedState.qml\n        MainWindow/AgroMaxDesktop.qml\n");
edit("src/MissionManager/PlanMasterController.cc",
  "_currentPlanFile = QString::asprintf(\"%s/%s.%s\", fileInfo.path().toLocal8Bit().data(), fileInfo.completeBaseName().toLocal8Bit().data(), AppSettings::planFileExtension);",
  "_currentPlanFile = fileInfo.path() + QLatin1Char('/') + fileInfo.completeBaseName() + QLatin1Char('.') + QString::fromLatin1(AppSettings::planFileExtension);");
edit("src/PlanView/PlanView.qml", "    QGCFileDialog {", `    function agromaxImportFile(filename) {
        if (_planMasterController.dirtyForSave || !mainWindow.allowViewSwitch()) {
            QGroundControl.showMessageDialog(_root, qsTr("AgroMax"), qsTr("Save or discard the current plan before importing another plan."))
            return false
        }
        if (QGroundControl.multiVehicleManager.activeVehicle && QGroundControl.multiVehicleManager.activeVehicle.armed) {
            QGroundControl.showMessageDialog(_root, qsTr("AgroMax"), qsTr("Disarm the vehicle before importing a plan."))
            return false
        }
        _planMasterController.loadFromFile(filename)
        if (_planMasterController.currentPlanFile.replace(/\\\\/g, "/") !== filename.replace(/\\\\/g, "/"))
            return false
        _planMasterController.fitViewportToItems()
        _missionController.setCurrentPlanViewSeqNum(0, true)
        return true
    }

    QGCFileDialog {`);
edit("src/MainWindow/MainWindow.qml", "    //-------------------------------------------------------------------------\n    //-- Actions",
  `    title: qsTr("AgroMax OS")

    header: AgroMaxDesktop {
        height: 60
        hostWindow: mainWindow
    }
    function agromaxImportPlan(filename) {
        if (!planView.agromaxImportFile(filename))
            return false
        mainWindow.showPlanView()
        return true
    }

    //-------------------------------------------------------------------------
    //-- Actions`);
for (const [file, value] of staged) writeFileSync(file, value);
console.log("AgroMax platform and native QGroundControl share the same QML ApplicationWindow.");
