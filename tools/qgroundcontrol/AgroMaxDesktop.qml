import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import QtWebEngine
import QGroundControl

Item {
    id: shell
    property var hostWindow: null
    property bool platformVisible: true
    property string pendingPlan: ""
    property string status: ""
    property string lastWorkspaceUrl: ""
    readonly property bool tradeVisible: isTradeAddress(browser.url.toString())
    readonly property string platformOrigin: agromaxPlatformOrigin
    readonly property var vehicle: QGroundControl.multiVehicleManager.activeVehicle

    component WorkspaceButton: Button {
        id: tab
        leftPadding: 14
        rightPadding: 14
        topPadding: 8
        bottomPadding: 8
        contentItem: Text {
            text: tab.text
            font: tab.font
            color: tab.highlighted ? "#ffffff" : "#1e392e"
            horizontalAlignment: Text.AlignHCenter
            verticalAlignment: Text.AlignVCenter
        }
        font.pixelSize: 13
        font.weight: Font.DemiBold
        background: Rectangle {
            implicitHeight: 36
            radius: 9
            color: tab.highlighted ? "#244d49" : tab.hovered ? "#e8ede6" : "#f5f6f2"
            border.width: tab.visualFocus ? 2 : 1
            border.color: tab.visualFocus ? "#42745a" : "#d4ded4"
        }
    }

    function trusted(address) {
        return address === platformOrigin || address.startsWith(platformOrigin + "/") ||
            address.startsWith(platformOrigin + "#") || address.startsWith(platformOrigin + "?")
    }

    function isTradeAddress(address) {
        return /#trade(?:\?|$)/.test(address)
    }

    function showNative() {
        if (!hostWindow || !hostWindow.allowViewSwitch()) return false
        platformVisible = false
        hostWindow.contentItem.forceActiveFocus()
        return true
    }

    function showPlatform(openTrade) {
        if (!hostWindow || !hostWindow.allowViewSwitch()) return
        platformVisible = true
        const address = browser.url.toString()
        if (openTrade && !isTradeAddress(address)) {
            if (trusted(address) && !/#drone-control(?:\?|$)/.test(address)) lastWorkspaceUrl = address
            browser.url = platformOrigin + "/#trade"
        } else if (!openTrade && (isTradeAddress(address) || /#drone-control(?:\?|$)/.test(address))) {
            browser.url = lastWorkspaceUrl && !isTradeAddress(lastWorkspaceUrl) ? lastWorkspaceUrl : platformOrigin
        }
        browser.forceActiveFocus()
    }

    function reviewPendingPlan() {
        if (!hostWindow || pendingPlan === "") return
        if (hostWindow.agromaxImportPlan(pendingPlan)) {
            platformVisible = false
            pendingPlan = ""
            status = qsTr("Plan incelemeye açıldı")
        } else {
            status = qsTr("Plan açılamadı. Yerel Plan ekranındaki uyarıyı incele.")
        }
    }

    Rectangle {
        anchors.fill: parent
        color: "#f1f4ef"
        Rectangle { anchors.bottom: parent.bottom; width: parent.width; height: 1; color: "#d5ded3" }
        RowLayout {
            anchors.fill: parent
            anchors.leftMargin: 14
            anchors.rightMargin: 14
            spacing: 10
            Image {
                source: "qrc:/res/AgroMaxDesktopMark.svg"
                sourceSize.width: 32
                Layout.preferredWidth: 32
                Layout.preferredHeight: 32
                fillMode: Image.PreserveAspectFit
            }
            WorkspaceButton {
                text: qsTr("Çalışma alanı")
                highlighted: shell.platformVisible && !shell.tradeVisible
                onClicked: shell.showPlatform(false)
            }
            WorkspaceButton {
                text: qsTr("Saha / Drone Kontrol")
                highlighted: !shell.platformVisible
                onClicked: shell.showNative()
            }
            WorkspaceButton {
                objectName: "agromax_trade_tab"
                text: qsTr("B2B Ticaret Merkezi")
                highlighted: shell.platformVisible && shell.tradeVisible
                onClicked: shell.showPlatform(true)
            }
            Label {
                text: !shell.vehicle ? qsTr("Araç bağlı değil") : shell.vehicle.armed ? qsTr("Araç kurulu") : qsTr("Araç bağlı")
                visible: shell.width >= 780 || !!shell.vehicle
                color: shell.vehicle && shell.vehicle.armed ? "#92440b" : "#415a4d"
            }
            Label { text: shell.status; color: "#415a4d"; elide: Text.ElideRight; Layout.minimumWidth: 0; Layout.fillWidth: true }
            WorkspaceButton { text: qsTr("Planı incele"); visible: shell.pendingPlan !== ""; onClicked: shell.reviewPendingPlan() }
            WorkspaceButton { text: qsTr("Yenile"); visible: shell.platformVisible; onClicked: browser.reload() }
        }
    }

    WebEngineProfile {
        id: agroProfile
        storageName: shell.platformOrigin.startsWith("http:") ? "AgroMaxLocal" : "AgroMaxPlatform"
        offTheRecord: false
        httpUserAgent: webOriginDefaults.httpUserAgent + " AgroMaxDesktop/2"
        onDownloadRequested: function(download) {
            const filename = download.downloadFileName.replace(/[^a-zA-Z0-9._-]/g, "_")
            download.downloadFileName = Date.now() + "-" + filename
            download.accept()
            shell.status = qsTr("Dosya indiriliyor…")
        }
        onDownloadFinished: function(download) {
            if (download.state !== WebEngineDownloadRequest.DownloadCompleted) {
                shell.status = qsTr("İndirme tamamlanamadı")
                return
            }
            shell.status = qsTr("Dosya indirildi")
            if (shell.trusted(browser.url.toString()) &&
                /^\d+-agromax-(?:review-)?(?:ORNEK-)?[a-fA-F0-9-]+-v\d+\.plan$/.test(download.downloadFileName)) {
                shell.pendingPlan = download.downloadDirectory + "/" + download.downloadFileName
                if (/^\d+-agromax-review-/.test(download.downloadFileName)) shell.reviewPendingPlan()
            }
        }
    }

    WebEngineProfile { id: webOriginDefaults; offTheRecord: true }

    WebEngineView {
        id: browser
        objectName: "agromax_platform_web"
        parent: shell.hostWindow ? shell.hostWindow.contentItem : null
        anchors.fill: parent
        anchors.topMargin: parent ? Math.max(0, shell.mapToItem(parent, 0, shell.height).y) : 0
        z: 50
        visible: shell.platformVisible
        profile: agroProfile
        url: shell.platformOrigin
        settings.unknownUrlSchemePolicy: WebEngineSettings.AllowUnknownUrlSchemesFromUserInteraction
        onUrlChanged: {
            const address = url.toString()
            if (!shell.trusted(address)) return
            if (/#drone-control(?:\?|$)/.test(address)) {
                if (shell.platformVisible) shell.showNative()
            } else if (!shell.isTradeAddress(address)) {
                shell.lastWorkspaceUrl = address
            }
        }
        onNavigationRequested: function(request) {
            if (!request.isMainFrame) return
            const address = request.url.toString()
            if (address === "agromax-qgc://open" || address === "agromax-qgc://open/") {
                request.reject()
                if (shell.trusted(browser.url.toString())) shell.showNative()
            } else if (address !== "about:blank" && !shell.trusted(address)) {
                request.reject()
                shell.status = qsTr("Dış bağlantıyı normal tarayıcıda aç.")
            }
        }
        onNewWindowRequested: function(request) {
            if (request.userInitiated && request.requestedUrl.toString().startsWith("https://"))
                Qt.openUrlExternally(request.requestedUrl)
        }
        onLoadingChanged: function(info) {
            if (info.status === WebEngineView.LoadFailedStatus)
                shell.status = qsTr("AgroMax bağlantısı kurulamadı. Yenile ile tekrar dene.")
            else if (info.status === WebEngineView.LoadSucceededStatus)
                shell.status = ""
        }
        onCertificateError: function(error) { error.rejectCertificate() }
    }
}
