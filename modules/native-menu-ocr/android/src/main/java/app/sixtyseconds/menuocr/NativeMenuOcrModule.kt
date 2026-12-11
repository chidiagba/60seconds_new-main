package app.sixtyseconds.menuocr

import android.net.Uri
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class NativeMenuOcrModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("NativeMenuOcr")

    AsyncFunction("recognizeText") { uri: String, promise: Promise ->
      val context = appContext.reactContext ?: error("Android application context is unavailable")
      val image = InputImage.fromFilePath(context, Uri.parse(uri))
      val recognizer = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)
      recognizer.process(image)
        .addOnSuccessListener { result ->
          val rotated = image.rotationDegrees % 180 != 0
          val width = (if (rotated) image.height else image.width).toDouble().coerceAtLeast(1.0)
          val height = (if (rotated) image.width else image.height).toDouble().coerceAtLeast(1.0)
          promise.resolve(result.textBlocks.flatMap { it.lines }.mapNotNull { line ->
            line.boundingBox?.let { box ->
              mapOf("text" to line.text, "x" to box.left / width, "y" to box.top / height,
                "width" to box.width() / width, "height" to box.height() / height)
            }
          })
        }
        .addOnFailureListener { error -> promise.reject("E_MENU_OCR", "The menu photo could not be read. Try a sharper photo.", error) }
        .addOnCompleteListener { recognizer.close() }
    }
  }
}
