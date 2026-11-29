package expo.modules.nexoranet

import android.content.Context
import android.net.Uri
import android.provider.DocumentsContract
import fi.iki.elonen.NanoHTTPD
import fi.iki.elonen.NanoHTTPD.IHTTPSession
import fi.iki.elonen.NanoHTTPD.Method
import fi.iki.elonen.NanoHTTPD.Response
import java.io.IOException
import java.util.concurrent.ConcurrentHashMap

data class HttpRequest(
  val method: String,
  val path: String,
  val query: Map<String, List<String>>,
  val headers: Map<String, String>,
  val body: String
)

data class HttpReply(val status: Int, val body: String)

class DownloadTicket(
  val uri: String,
  val name: String,
  val size: Long,
  val mime: String,
  val expiresAt: Long
)

class UploadTicket(val uri: String, val size: Long, val expiresAt: Long)

private const val MAX_BODY_BYTES = 64 * 1024

class NexoraServer(
  port: Int,
  private val context: Context,
  private val handler: (HttpRequest) -> HttpReply
) : NanoHTTPD(port) {

  private val tickets = ConcurrentHashMap<String, DownloadTicket>()
  private val uploads = ConcurrentHashMap<String, UploadTicket>()

  fun addTicket(id: String, ticket: DownloadTicket) {
    val now = System.currentTimeMillis()
    tickets.entries.removeIf { it.value.expiresAt < now }
    tickets[id] = ticket
  }

  fun addUploadTicket(id: String, ticket: UploadTicket) {
    val now = System.currentTimeMillis()
    // Unused tickets leave an empty placeholder file behind, so clean those up.
    uploads.entries.removeIf { entry ->
      val expired = entry.value.expiresAt < now
      if (expired) deleteDocument(entry.value.uri)
      expired
    }
    uploads[id] = ticket
  }

  override fun serve(session: IHTTPSession): Response {
    // File transfers skip JavaScript: the ticket was already checked there.
    if (session.method == Method.GET && session.uri.startsWith("/dl/")) {
      return serveDownload(session.uri.removePrefix("/dl/"))
    }
    if (session.method == Method.PUT && session.uri.startsWith("/ul/")) {
      return serveUpload(session, session.uri.removePrefix("/ul/"))
    }

    val length = session.headers["content-length"]?.toLongOrNull() ?: 0L
    if (length > MAX_BODY_BYTES) return reply(HttpReply(413, """{"error":"too_large"}"""))

    var body = ""
    if (session.method == Method.POST || session.method == Method.PUT) {
      try {
        val files = HashMap<String, String>()
        session.parseBody(files)
        body = files["postData"] ?: ""
      } catch (e: Exception) {
        return reply(HttpReply(400, """{"error":"bad_request"}"""))
      }
    }

    val request = HttpRequest(session.method.name, session.uri, session.parameters, session.headers, body)
    return reply(handler(request))
  }

  private fun serveDownload(id: String): Response {
    val ticket = tickets.remove(id) // removing it makes the ticket single-use
    if (ticket == null || ticket.expiresAt < System.currentTimeMillis()) {
      return reply(HttpReply(404, """{"error":"no_such_download"}"""))
    }
    return try {
      val stream = context.contentResolver.openInputStream(Uri.parse(ticket.uri))
        ?: return reply(HttpReply(404, """{"error":"not_found"}"""))
      val response = if (ticket.size >= 0) {
        newFixedLengthResponse(Response.Status.OK, ticket.mime, stream, ticket.size)
      } else {
        newChunkedResponse(Response.Status.OK, ticket.mime, stream)
      }
      response.addHeader("Content-Disposition", "attachment; filename=\"${headerSafe(ticket.name)}\"")
      response
    } catch (e: Exception) {
      reply(HttpReply(500, """{"error":"cannot_read"}"""))
    }
  }

  private fun serveUpload(session: IHTTPSession, id: String): Response {
    val ticket = uploads.remove(id) // single-use
    if (ticket == null || ticket.expiresAt < System.currentTimeMillis()) {
      if (ticket != null) deleteDocument(ticket.uri)
      return reply(HttpReply(404, """{"error":"no_such_upload"}"""))
    }

    val declared = session.headers["content-length"]?.toLongOrNull()
    if (declared == null || declared != ticket.size) {
      deleteDocument(ticket.uri)
      return reply(HttpReply(400, """{"error":"size_mismatch"}"""))
    }

    return try {
      val out = context.contentResolver.openOutputStream(Uri.parse(ticket.uri), "wt")
        ?: throw IOException("cannot open destination")
      out.use {
        val input = session.inputStream
        val buffer = ByteArray(64 * 1024)
        var remaining = ticket.size
        while (remaining > 0) {
          val n = input.read(buffer, 0, minOf(buffer.size.toLong(), remaining).toInt())
          if (n < 0) throw IOException("connection closed early")
          it.write(buffer, 0, n)
          remaining -= n
        }
        it.flush()
      }
      reply(HttpReply(200, """{"ok":true}"""))
    } catch (e: Exception) {
      deleteDocument(ticket.uri) // never leave a half-written file behind
      reply(HttpReply(500, """{"error":"upload_failed"}"""))
    }
  }

  private fun deleteDocument(uri: String) {
    try {
      DocumentsContract.deleteDocument(context.contentResolver, Uri.parse(uri))
    } catch (e: Exception) {
      // nothing more we can do
    }
  }

  private fun headerSafe(name: String): String =
    name.map { if (it.code in 32..126 && it != '"' && it != '\\') it else '_' }.joinToString("")

  private fun reply(r: HttpReply): Response {
    val status = object : Response.IStatus {
      override fun getDescription() = "${r.status}"
      override fun getRequestStatus() = r.status
    }
    return newFixedLengthResponse(status, "application/json", r.body)
  }
}